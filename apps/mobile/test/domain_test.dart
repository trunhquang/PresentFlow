import 'package:flutter_test/flutter_test.dart';
import 'package:presentflow_mobile/domain/models.dart';
import 'package:presentflow_mobile/domain/release.dart';
import 'package:presentflow_mobile/application/notes.dart';

const sid='10000000-0000-0000-0000-000000000001',other='10000000-0000-0000-0000-000000000002';
const ids=['20000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000003','20000000-0000-0000-0000-000000000007'];
Json slide(String id)=>{'slideId':id,'title':'Authorized','body':'Text','authorizedAssetIds':[]};
Json release(int i,int ordinal)=>{'slideId':ids[i],'ordinal':ordinal};
Json live(int seq,List<Json> entries,String current)=>{'sessionId':sid,'state':'live','sequence':seq,'currentSlideId':current,'currentSlide':slide(current),'releasedSlides':entries};
Snapshot snap(int seq,List<Json> entries,String current)=>Snapshot.parse(live(seq,entries,current),sid);
Json hint(int seq,{String session=sid,String kind='session.changed'})=>{'sessionId':session,'sequence':seq,'kind':kind};

void main(){
  test('jump releases exact set; review cursor remains independent and backtracking keeps release',(){
    final r=ReleaseReducer(snap(0,[release(0,1)],ids[0]));
    expect(r.review(ids[0]),true);
    expect(r.hint(Hint.parse(hint(2),sid,HintKind.changed)!),true);
    expect(r.snapshot.seq,0);expect(r.snapshot.current!.id,ids[0]);
    expect(r.apply(snap(1,[release(0,1),release(1,2)],ids[1])),false);
    expect(r.apply(snap(2,[release(0,1),release(3,7)],ids[3])),true);
    expect(r.snapshot.current!.id,ids[3]);expect(r.selectedId,ids[0]);
    expect(r.review(ids[2]),false);expect(r.selectedId,ids[0]);
    expect(r.apply(snap(3,[release(0,1)],ids[0])),false);
    expect(r.review(ids[3]),true);
    expect(r.apply(snap(3,[release(0,1),release(3,7)],ids[0])),true);
    expect(r.selectedId,ids[3]);r.follow();expect(r.selectedId,ids[0]);
  });
  test('ignore foreign, duplicate, malformed and stale hints and snapshots; terminal is sticky',(){
    final r=ReleaseReducer(snap(2,[release(0,1),release(1,2)],ids[1]));
    expect(Hint.parse(hint(5,session:other),sid,HintKind.changed),isNull);
    expect(Hint.parse({...hint(5),'body':'private'},sid,HintKind.changed),isNull);
    expect(Hint.parse({...hint(5),'sequence':-1},sid,HintKind.changed),isNull);
    expect(Hint.parse(hint(5,kind:'session.ended'),sid,HintKind.changed),isNull);
    expect(r.hint(Hint.parse(hint(2),sid,HintKind.changed)!),false);
    expect(r.hint(Hint.parse(hint(4),sid,HintKind.changed)!),true);
    expect(r.apply(snap(3,[release(0,1),release(1,2)],ids[0])),false);
    expect(r.apply(snap(4,[release(0,1),release(1,2)],ids[0])),true);
    expect(r.apply(snap(4,[release(0,1),release(1,2)],ids[1])),false);
    expect(r.apply(Snapshot.parse({'sessionId':sid,'state':'ended','sequence':5},sid)),true);
    expect(r.snapshot.ended,true);expect(r.selectedId,isNull);expect(r.review(ids[0]),false);
    expect(r.apply(snap(6,[release(0,1),release(1,2)],ids[0])),false);
  });
  test('strict participant DTO rejects private fields, duplicates, malformed release and session scope',(){
    final good=live(0,[release(0,1)],ids[0]);
    for(final bad in [
      {...good,'speakerNotes':'private'},
      {...good,'sessionId':other},
      {...good,'currentSlide':{...slide(ids[0]),'nextSlide':'secret'}},
      live(0,[release(0,1)],ids[1]),
      live(0,[release(3,7),release(0,1)],ids[0]),
      live(0,[release(0,1),release(0,2)],ids[0]),
    ]){expect(()=>Snapshot.parse(bad,sid),throwsFormatException);}
    expect(()=>Slide.parse({...slide(ids[0]),'authorizedAssetIds':[ids[1],ids[1]]}),throwsFormatException);
    final joined={'sessionId':sid,'membershipId':other,'role':'participant','token':'pfg1_'+('A'*43),'expiresAt':DateTime.now().toUtc().add(const Duration(minutes:5)).toIso8601String(),'snapshot':good};
    final j=GuestJoin.parse(joined);
    expect(j.identity.kind,IdentityKind.participant);expect(j.identity.toString(),isNot(contains(j.identity.bearer)));
    j.identity.clear();expect(j.identity.usable,false);expect(()=>j.identity.bearer,throwsStateError);
    expect(()=>GuestJoin.parse({...joined,'role':'host'}),throwsFormatException);
    expect(()=>GuestJoin.parse({...joined,'expiresAt':'2000-01-01T00:00:00Z'}),throwsFormatException);
  });
  test('host command ID immutable, receipt must match exact command and version',(){
    final command=HostCommand.move(3,Move.jump,target:ids[3]);
    expect(command.body,{'commandId':command.id,'expectedSequence':3,'action':'jump','slideId':ids[3]});
    expect(HostCommand.move(3,Move.next).id,isNot(command.id));
    final good={'commandId':command.id,'sequence':4,'currentSlideId':ids[3]};
    expect(CommandReceipt.parse(good,command).seq,4);
    expect(()=>CommandReceipt.parse({...good,'sequence':5},command),throwsFormatException);
    expect(()=>CommandReceipt.parse({...good,'currentSlideId':ids[0]},command),throwsFormatException);
    expect(()=>HostCommand.move(3,Move.jump),throwsFormatException);
    expect(HostCommand.end(3).body.keys,unorderedEquals(['commandId','expectedSequence']));
  });
  test('note edit while save in flight and exact lost response preserve newer typing',(){
    final e=NoteDraft()..reconcile(const Note('',0))..edit('first');
    final p=e.beginSave()!;expect(p.json,{'body':'first','expectedVersion':0});
    e.edit('newer');e.saved(const Note('first',1));expect(e.draft,'newer');expect(e.dirty,true);
    final next=e.beginSave()!;e.failed();
    e.reconcile(const Note('first',1));expect(identical(e.beginSave(),next),true);
    e.edit('latest');e.failed();e.reconcile(const Note('newer',2));
    expect(e.pending,isNull);expect(e.draft,'latest');expect(e.beginSave()!.expectedVersion,2);
    e.saved(const Note('latest',3));expect(e.dirty,false);
  });
  test('note conflict requires explicit choice, rejects stale server version',(){
    final e=NoteDraft()..reconcile(const Note('base',4))..edit('local');
    e.beginSave();e.failed();e.reconcile(const Note('remote',5));
    expect(e.conflict!.body,'remote');expect(e.draft,'local');expect(e.beginSave(),isNull);
    expect(()=>e.reconcile(const Note('old',4)),throwsFormatException);
    e.resolve(keepDraft:true);expect(e.beginSave()!.expectedVersion,5);
    e.saved(const Note('local',6));e.edit('discard');e.beginSave();e.failed();e.reconcile(const Note('server',7));
    e.resolve(keepDraft:false);expect(e.draft,'server');expect(e.dirty,false);
    e.clear();expect(e.ack,isNull);expect(e.draft,'');
  });
  test('note Unicode scalar bounds, invalid surrogates and int32 limit',(){
    expect(validNote('🐎'*50000),true);expect(validNote('🐎'*50001),false);
    expect(validNote(String.fromCharCode(0xd800)),false);expect(validNote('a\u0000b'),false);
    expect(()=>Note.parse({'body':'not empty','version':0}),throwsFormatException);
    expect(()=>Note.parse({'body':'x','version':maxNoteVersion+1}),throwsFormatException);
    final e=NoteDraft()..reconcile(const Note('old',maxNoteVersion))..edit('new');
    expect(()=>e.beginSave(),throwsA(isA<Exception>()));
    final clear=NoteDraft()..reconcile(const Note('old',2))..edit('');
    expect(clear.beginSave()!.json,{'body':'','expectedVersion':2});
    clear.saved(const Note('',3));expect(clear.dirty,false);
  });
}
