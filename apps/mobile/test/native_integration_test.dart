// Actual Dart VM, not widget mocks, against the disposable CI backend.
// No platform wrappers or physical-device claim in F001-13.
import 'dart:convert';
import 'dart:io';
import 'package:flutter_test/flutter_test.dart';
import 'package:presentflow_mobile/domain/models.dart';
import 'package:presentflow_mobile/infrastructure/api.dart';
import 'package:presentflow_mobile/infrastructure/realtime.dart';
import 'package:presentflow_mobile/application/participant.dart';
import 'package:presentflow_mobile/application/notes.dart';

final fixturePath=Platform.environment['PF_NATIVE_FIXTURE'];
Future<void> until(bool Function() condition,String label)async{
  final end=DateTime.now().add(const Duration(seconds:16));
  while(!condition()){
    if(DateTime.now().isAfter(end))fail('Timeout: $label');
    await Future<void>.delayed(const Duration(milliseconds:30));
  }
}
Matcher status(int code)=>isA<ApiFailure>().having((e)=>e.status,'HTTP status',code);
void main(){
  test('native API + actual Socket.IO: scoped guest, release, lifecycle reconnect, notes, assets and end',()async{
    final fixture=jsonDecode(File(fixturePath!).readAsStringSync()) as Map<String,dynamic>;
    final origin=fixture['origin'] as String;
    expect(Platform.environment['CI'],'true');
    final api=PresentFlowApi(origin,allowDevelopmentHttp:true);
    final controllers=<ParticipantController>[];
    final stores=<NotesStore>[];
    final factory=nativeSocketFactory(origin,allowDevelopmentHttp:true);
    ParticipantController track(GuestJoin j,LinkFactory f){
      final c=ParticipantController(api,j,f);controllers.add(c);c.start();return c;
    }
    try{
      final host=await api.authenticateTeacher(fixture['host'] as String);
      final foreign=await api.authenticateTeacher(fixture['foreign'] as String);
      await expectLater(api.authenticateTeacher(fixture['unentitled'] as String),throwsA(status(403)));
      final workspace=await api.workspace(host);
      final d=fixture['deck'] as Map<String,dynamic>,other=fixture['other'] as Map<String,dynamic>;
      final slides=List<String>.from(d['slides'] as List),assets=List<String>.from(d['assets'] as List);
      expect(workspace.rooms.any((r)=>r.id==d['room']),true);
      expect(workspace.rooms.any((r)=>r.id==other['room']),false);
      final room=await api.createRoom(host,'Native CI room');expect(room.name,'Native CI room');
      final start=await api.start(host,d['room'] as String,d['revision'] as String);
      final different=await api.start(foreign,other['room'] as String,other['revision'] as String);
      final same=await api.start(host,d['room'] as String,d['revision'] as String);
      final id=start.snapshot.sessionId;
      final a=track(await api.join(start.code,'Native A'),factory);
      final b=track(await api.join(start.code,'Native B'),factory);
      final isolated=track(await api.join(different.code,'Other room'),factory);
      final sameRoom=track(await api.join(same.code,'Same room separate session'),factory);
      await until(()=>controllers.every((c)=>c.state==LinkState.realtime),'initial real sockets ready');
      expect(a.snapshot!.released.map((r)=>r.ordinal),[1]);
      expect(a.review(slides[0]),true);expect(a.review(slides[2]),false);
      final presenter=await api.presenter(host,id);
      expect(presenter.speakerNotes,'PRIVATE_NOTES_1');expect(presenter.next!.id,slides[1]);
      await expectLater(api.presenter(a.identity,id),throwsA(status(403)));
      await expectLater(api.slide(a.identity,id,slides[2]),throwsA(status(404)));
      await expectLater(api.asset(a.identity,id,assets[2]),throwsA(status(404)));
      await expectLater(api.note(a.identity,id,slides[2]),throwsA(status(404)));
      await expectLater(api.snapshot(a.identity,same.snapshot.sessionId),throwsA(status(403)));
      final authorized=await a.slide(slides[0]);
      final bytes=await a.asset(authorized,assets[0]);expect(bytes.mediaType,'image/png');expect(bytes.bytes.length,greaterThan(24));
      expect(()=>a.asset(authorized,assets[2]),throwsA(status(403)));
      // Prove actual hints drive state well before the 10s fallback poll by
      // observing the controller's syncing transition after committed command.
      var sawHint=false;
      final sub=a.changes.listen((_){if(a.state==LinkState.syncing)sawHint=true;});
      final cmd=HostCommand.move(0,Move.jump,target:slides[3]);
      final receipt=await api.move(host,id,cmd);
      expect(receipt.seq,1);
      await until(()=>a.snapshot?.seq==1&&b.snapshot?.seq==1,'real event jump');
      expect(sawHint,true);await sub.cancel();
      expect(a.selectedId,slides[0]);expect(a.snapshot!.current!.id,slides[3]);expect(b.selectedId,slides[3]);
      expect(a.snapshot!.released.map((r)=>r.ordinal),[1,7]);
      expect(isolated.snapshot!.seq,0);expect(sameRoom.snapshot!.seq,0);
      expect((await api.move(host,id,cmd)).seq,1);
      final late=track(await api.join(start.code,'Late native'),factory);
      await until(()=>late.state==LinkState.realtime,'late join');expect(late.selectedId,slides[3]);
      expect(late.snapshot!.released.map((r)=>r.ordinal),[1,7]);
      final notes=NotesStore(a);stores.add(notes);
      await notes.sync(slides[0]);final entry=notes.open(slides[0]);expect(entry.ack!.version,0);
      entry.edit('Private native 🐎');await notes.sync(slides[0]);expect(entry.ack!.version,1);
      expect((await api.note(b.identity,id,slides[0])).body,'');
      a.pause();expect(a.state,LinkState.paused);entry.edit('offline draft');
      await api.move(host,id,HostCommand.move(1,Move.jump,target:slides[1]));
      await until(()=>b.snapshot?.seq==2,'live follower while A paused');
      expect(a.snapshot!.seq,1);expect(entry.draft,'offline draft');
      // Same membership writer creates real CAS conflict during app pause.
      await api.saveNote(a.identity,id,slides[0],NoteWrite('remote edit',1));
      a.resume();
      await until(()=>a.state==LinkState.realtime&&a.snapshot?.seq==2,'reconnect snapshot');
      expect(a.selectedId,slides[0]);expect(a.snapshot!.current!.id,slides[1]);
      await notes.sync(slides[0]);expect(entry.conflict!.body,'remote edit');expect(entry.draft,'offline draft');
      entry.resolve(keepDraft:true);await notes.sync(slides[0]);expect(entry.ack!.version,3);
      expect((await api.note(a.identity,id,slides[0])).body,'offline draft');
      // HTTP fallback with real unreachable Socket.IO transport.
      final fallback=track(await api.join(start.code,'HTTP fallback'),nativeSocketFactory('http://127.0.0.1:1',allowDevelopmentHttp:true));
      await until(()=>fallback.state==LinkState.httpFallback,'HTTP fallback');
      a.goLive();expect(a.selectedId,slides[1]);
      await api.end(host,id,HostCommand.end(2));
      await until(()=>a.terminal==TerminalReason.ended&&b.terminal==TerminalReason.ended&&late.terminal==TerminalReason.ended,'end via socket');
      await until(()=>fallback.terminal==TerminalReason.ended,'end via HTTP fallback');
      expect(a.snapshot,isNull);expect(a.identity.usable,false);expect(entry.draft,'');expect(entry.ack,isNull);
      expect(isolated.snapshot!.seq,0);expect(sameRoom.snapshot!.seq,0);
      host.clear();foreign.clear();
    }finally{
      for(final s in stores){s.dispose();}
      for(final c in controllers){c.dispose();}
      api.close();
    }
  },tags:['native-live'],skip:fixturePath==null?'Requires CI disposable Fastify/PostgreSQL fixture':false,timeout:const Timeout(Duration(minutes:2)));
}
