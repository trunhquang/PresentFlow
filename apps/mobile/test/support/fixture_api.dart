import 'package:presentflow_mobile/domain/models.dart';
import 'package:presentflow_mobile/domain/release.dart';
import 'package:presentflow_mobile/infrastructure/api.dart';
import 'package:presentflow_mobile/infrastructure/realtime.dart';

const sessionId='10000000-0000-0000-0000-000000000001';
const roomId='10000000-0000-0000-0000-000000000002';
const revisionId='10000000-0000-0000-0000-000000000003';
const userId='10000000-0000-0000-0000-000000000004';
const membershipId='10000000-0000-0000-0000-000000000005';
const slideIds=['20000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000003','20000000-0000-0000-0000-000000000007'];
const ordinals=[1,2,3,7];
const code='ABCDEFGHJKLM';
String expiry()=>DateTime.now().toUtc().add(const Duration(minutes:20)).toIso8601String();
Json slideJson(int index)=>{'slideId':slideIds[index],'title':'Slide ${ordinals[index]} — TicketBox','body':'Nội dung kiểm thử ${ordinals[index]}','authorizedAssetIds':[]};
class FixtureLink implements RealtimeLink{
  final FixtureApi api;final void Function() ready;final void Function(Hint) hint;final void Function() lost;
  bool closed=false;
  FixtureLink(this.api,this.ready,this.hint,this.lost);
  @override void connect(){if(!closed){api.links.add(this);ready();}}
  @override void dispose(){closed=true;api.links.remove(this);}
}
/// Deterministic widget fixture only. Production app uses actual native API.
class FixtureApi extends PresentFlowApi{
  FixtureApi():super('https://fixture.example.test');
  final links=<FixtureLink>{};
  final notes=<String,Note>{};
  final receipts=<String,CommandReceipt>{};
  final endReceipts=<String,Snapshot>{};
  final commands=<HostCommand>[];
  final released=<int>{0};
  int seq=0,index=0;
  bool ended=false,offline=false,dropNext=false,deny=false,extraRoom=false;
  int slideReads=0,assetReads=0,noteWrites=0;
  LinkFactory get factory=>(identity,id,ready,hint,lost)=>FixtureLink(this,ready,hint,lost);
  Json get raw=>ended?{'sessionId':sessionId,'state':'ended','sequence':seq}:{
    'sessionId':sessionId,'state':'live','sequence':seq,'currentSlideId':slideIds[index],'currentSlide':slideJson(index),
    'releasedSlides':(released.toList()..sort()).map((i)=>{'slideId':slideIds[i],'ordinal':ordinals[i]}).toList()};
  void check(){if(offline)throw const ApiFailure(503,'CONNECTION_LOST');if(deny)throw const ApiFailure(403,'FORBIDDEN');}
  void emit(){
    final kind=ended?HintKind.ended:HintKind.changed;
    final h=Hint.parse({'sessionId':sessionId,'sequence':seq,'kind':ended?'session.ended':'session.changed'},sessionId,kind)!;
    for(final l in links.toList())l.hint(h);
  }
  void advance(int to){index=to;released.add(to);seq++;emit();}
  void finish(){ended=true;seq++;emit();}
  @override Future<Identity> authenticateTeacher(String token)async{
    check();if(token!='teacher.test.token')throw const ApiFailure(403,'FORBIDDEN');
    return Identity.teacher({'kind':'user','userId':userId,'teacherEntitled':true,'expiresAt':expiry()},token);
  }
  @override Future<GuestJoin> join(String code,String displayName)async{
    check();if(code!='ABCDEFGHJKLM')throw const ApiFailure(404,'NOT_FOUND');
    return GuestJoin.parse({'sessionId':sessionId,'membershipId':membershipId,'role':'participant','token':'pfg1_'+('A'*43),'expiresAt':expiry(),'snapshot':raw});
  }
  @override Future<Workspace> workspace(Identity i)async{
    check();return Workspace.parse({'rooms':[{'roomId':roomId,'name':'Lớp SE01'},if(extraRoom){'roomId':userId,'name':'Phòng mới'}],
      'revisions':[{'revisionId':revisionId,'roomId':roomId,'title':'TicketBox','revision':1}],
      'sessions':ended?[]:[{'sessionId':sessionId,'roomId':roomId,'title':'TicketBox'}],'limited':false});
  }
  @override Future<Room> createRoom(Identity i,String name)async{
    check();extraRoom=true;return Room.parse({'roomId':userId,'name':name});
  }
  @override Future<SessionStart> start(Identity i,String room,String revision)async{
    check();return SessionStart.parse({'sessionId':sessionId,'joinCode':code,'joinExpiresAt':expiry(),'snapshot':raw});
  }
  @override Future<Snapshot> snapshot(Identity i,String id)async{check();return Snapshot.parse(raw,id);}
  @override Future<Presenter> presenter(Identity i,String id)async{
    check();if(i.kind!=IdentityKind.teacher)throw const ApiFailure(403,'FORBIDDEN');
    return Presenter.parse({'sessionId':id,'sequence':seq,'currentSlide':slideJson(index),'speakerNotes':'PRIVATE_NOTES_${ordinals[index]}',
      'nextSlide':index<3?slideJson(index+1):null,'outline':[for(var j=0;j<4;j++){'slideId':slideIds[j],'ordinal':ordinals[j],'title':'Slide ${ordinals[j]} — TicketBox'}]},id);
  }
  @override Future<CommandReceipt> move(Identity i,String id,HostCommand command)async{
    check();commands.add(command);
    if(receipts.containsKey(command.id))return receipts[command.id]!;
    if(command.expected!=seq)throw const ApiFailure(409,'STALE_SEQUENCE');
    final target=switch(command.move!){Move.next=>index+1,Move.previous=>index-1,Move.jump=>slideIds.indexOf(command.target!)};
    advance(target);
    final receipt=CommandReceipt.parse({'commandId':command.id,'sequence':seq,'currentSlideId':slideIds[index]},command);receipts[command.id]=receipt;
    if(dropNext){dropNext=false;throw const ApiFailure(503,'CONNECTION_LOST');}
    return receipt;
  }
  @override Future<Snapshot> end(Identity i,String id,HostCommand command)async{
    check();if(endReceipts.containsKey(command.id))return endReceipts[command.id]!;
    if(command.expected!=seq)throw const ApiFailure(409,'STALE_SEQUENCE');
    finish();return endReceipts[command.id]=Snapshot.parse(raw,id);
  }
  @override Future<Slide> slide(Identity i,String id,String slide)async{
    check();slideReads++;final j=slideIds.indexOf(slide);
    if(!released.contains(j))throw const ApiFailure(404,'NOT_FOUND');
    return Slide.parse(slideJson(j));
  }
  @override Future<Note> note(Identity i,String id,String slide)async{
    check();return notes[slide]??const Note('',0);
  }
  @override Future<Note> saveNote(Identity i,String id,String slide,NoteWrite write)async{
    check();final n=notes[slide]??const Note('',0);
    if(n.version!=write.expectedVersion)throw const ApiFailure(409,'NOTE_VERSION_CONFLICT');
    noteWrites++;return notes[slide]=Note(write.body,n.version+1);
  }
}
