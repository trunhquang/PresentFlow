// Device-side integration: runs the actual production entrypoint using real
// Fastify/PostgreSQL/Socket.IO. Test identities are retrieved only from a
// disposable loopback CI service. Never compile credentials into the APK.
import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:presentflow_mobile/main.dart' as app;
import 'package:presentflow_mobile/domain/models.dart';
import 'package:presentflow_mobile/domain/authoring.dart';
import 'package:presentflow_mobile/infrastructure/api.dart';
import 'package:presentflow_mobile/infrastructure/pptx_picker.dart';
import 'support/controlled_input.dart';

const origin=String.fromEnvironment('PF_API_ORIGIN');
const handoff=String.fromEnvironment('PF_NATIVE_TEST_ORIGIN');
late final IntegrationTestWidgetsFlutterBinding binding;
Future<Map<String,dynamic>> fixture()async{
  if(origin!='http://127.0.0.1:3101'||handoff!='http://127.0.0.1:3102')throw StateError('CI loopback required');
  // Read-only bootstrap GET only, before any UI or command assertion.
  // No retry of invalid HTTP status, header, schema, mutations or whole tests.
  const maxAttempts=4;
  for(var attempt=1;attempt<=maxAttempts;attempt++){
    final http=HttpClient()..connectionTimeout=const Duration(seconds:6)..findProxy=((_)=>'DIRECT');
    print('PF_DEVICE_FIXTURE_ATTEMPT: $attempt/$maxAttempts');
    try{
      Future<Map<String,dynamic>> read()async{
        final request=await http.getUrl(Uri.parse('$handoff/fixture'));
        request.followRedirects=false;
        final res=await request.close();
        if(res.statusCode!=200)throw StateError('Fixture unavailable: HTTP '+res.statusCode.toString());
        if(res.headers.value('x-presentflow-fixture')!='device-ci-v1')throw StateError('Fixture response not from CI handoff');
        return jsonDecode(await utf8.decoder.bind(res).join()) as Map<String,dynamic>;
      }
      final data=await read().timeout(const Duration(seconds:8));
      print('PF_DEVICE_FIXTURE: HTTP 200 from disposable loopback handoff');
      return data;
    }on SocketException{
      print('PF_DEVICE_FIXTURE_RETRY: attempt=$attempt reason=socket');
      if(attempt==maxAttempts)rethrow;
    }on TimeoutException{
      print('PF_DEVICE_FIXTURE_RETRY: attempt=$attempt reason=timeout');
      if(attempt==maxAttempts)rethrow;
    }on HttpException{
      print('PF_DEVICE_FIXTURE_RETRY: attempt=$attempt reason=http-transport');
      if(attempt==maxAttempts)rethrow;
    }finally{http.close(force:true);}
    // 6, 12, 24s: even immediate refusals allow the bounded guard to recover.
    await Future<void>.delayed(Duration(seconds:6*(1<<(attempt-1))));
  }
  throw StateError('Fixture retry budget exhausted');
}
Future<void> waitFor(WidgetTester t,bool Function() condition,String label,{int seconds=20})async{
  final stop=DateTime.now().add(Duration(seconds:seconds));
  while(true){
    await t.pump(const Duration(milliseconds:100));
    if(condition())return;
    if(DateTime.now().isAfter(stop))fail('Timeout: $label');
    await Future<void>.delayed(const Duration(milliseconds:100));
  }
}
Future<void> seen(WidgetTester t,Finder finder,String label)=>waitFor(t,()=>finder.evaluate().isNotEmpty,label);
Finder key(String value)=>find.byKey(ValueKey(value));
bool actionable(WidgetTester t,Finder finder){
  if(finder.hitTestable().evaluate().isEmpty)return false;
  final w=t.widget(finder.hitTestable().first);
  if(w is ButtonStyleButton)return w.onPressed!=null;
  if(w is IconButton)return w.onPressed!=null;
  return true;
}
Future<void> tap(WidgetTester t,Finder finder,String label)async{
  // A live Android keyboard can move the button while a gesture is in flight.
  // Dismiss focus and settle the viewport before sending an actual tap.
  FocusManager.instance.primaryFocus?.unfocus();
  await t.pump(const Duration(milliseconds:400));
  await seen(t,finder,label);
  await t.ensureVisible(finder.first);
  await t.pump(const Duration(milliseconds:300));
  await waitFor(t,()=>actionable(t,finder),'enabled and visible $label');
  await t.tap(finder.hitTestable().first);
  await t.pump(const Duration(milliseconds:300));
  print('PF_DEVICE_ACTION: $label');
}
Future<void> enter(WidgetTester t,String field,String value)async{
  await controlledEnter(t,key(field),value,field);
  print('PF_DEVICE_INPUT: $field committed');
}
Future<void> shot(WidgetTester t,String name)async{
  FocusManager.instance.primaryFocus?.unfocus();
  await t.pump(const Duration(milliseconds:400));
  await binding.takeScreenshot(name);
}
Future<void> login(WidgetTester t,String token)async{
  await enter(t,'access-token',token);
  await tap(t,find.widgetWithText(FilledButton,'Kết nối người trình bày'),'connect presenter');
  final workspace=find.text('Tải lại danh sách');
  try{
    await seen(t,workspace,'presenter workspace');
  }catch(_){
    // Report only known, non-secret UI states. Avoid widget-tree dumps
    // or credential values in CI logs.
    final entry=find.byKey(const ValueKey('access-token')).evaluate().isNotEmpty;
    final denied=find.text('Bạn không có quyền thực hiện thao tác này.').evaluate().isNotEmpty;
    final unauthorized=find.text('Phiên xác thực không hợp lệ hoặc đã hết hạn.').evaluate().isNotEmpty;
    final unavailable=find.text('Không thể hoàn tất yêu cầu. Kiểm tra kết nối và thử lại.').evaluate().isNotEmpty;
    final busy=find.byType(LinearProgressIndicator).evaluate().isNotEmpty;
    print('PF_DEVICE_LOGIN_STATE: entry=$entry denied=$denied unauthorized=$unauthorized unavailable=$unavailable busy=$busy');
    rethrow;
  }
  print('PF_DEVICE_CHECK: presenter workspace opened');
}
Future<void> join(WidgetTester t,String code,String name)async{
  await seen(t,key('join-code'),'join form');await enter(t,'join-code',code);await enter(t,'display-name',name);
  await tap(t,find.widgetWithText(FilledButton,'Tham gia phiên'),'join session');
  await seen(t,find.text('Đã kết nối realtime'),'real Socket.IO ready');
}
Future<void> selectRelease(WidgetTester t,int ordinal)=>tap(t,key('released-$ordinal'),'release $ordinal');
Future<String> invite(WidgetTester t)async{
  await tap(t,find.text('Mời tham gia'),'invite');
  await seen(t,key('host-join-code'),'join code');
  final code=t.widget<SelectableText>(key('host-join-code')).data!;
  expect(RegExp(r'^[A-HJ-NP-Z2-9]{12}$').hasMatch(code),true);
  await tap(t,find.text('Mời tham gia'),'close invite');
  return code;
}
Future<void> hostBackAndLogout(WidgetTester t)async{
  await tap(t,find.byTooltip('Quay lại phòng'),'back to workspace');
  await seen(t,find.byTooltip('Đăng xuất'),'logout available');
  await tap(t,find.byTooltip('Đăng xuất'),'logout');
  await tap(t,find.text('Tôi là người tham gia — Vào phiên'),'switch participant');
}
Future<void> openRoomAndStart(WidgetTester t,Map<String,dynamic> deck)async{
  await tap(t,key('room-${deck['room']}'),'room');
  await tap(t,key('revision-${deck['revision']}'),'approved presentation');
  await tap(t,find.text('Bắt đầu trình chiếu'),'start session');
  await seen(t,find.text('Đang trình chiếu'),'presenter loaded');
}
Future<String> activeSession(PresentFlowApi api,Identity host,Map<String,dynamic> deck)async{
  final w=await api.workspace(host);
  return w.sessions.singleWhere((s)=>s.roomId==deck['room']).id;
}

// F001-18 barriers are CI-only and deliberately independent of the API
// connection. Never use them as a substitute for assertions on the real UI.
Future<Map<String,dynamic>?> coordination(String stage,{Map<String,dynamic>? send})async{
  final client=HttpClient()..connectionTimeout=const Duration(seconds:3)..findProxy=((_)=>'DIRECT');
  try{
    final uri=Uri.parse('$handoff/coord/$stage');
    final req=send==null?await client.getUrl(uri):await client.postUrl(uri);
    req.followRedirects=false;
    if(send!=null){req.headers.contentType=ContentType.json;req.write(jsonEncode(send));}
    final res=await req.close().timeout(const Duration(seconds:5));
    final value=await utf8.decoder.bind(res).join().timeout(const Duration(seconds:5));
    if(send==null&&res.statusCode==404)return null;
    expect(res.statusCode,send==null?200:201,reason:'CI barrier $stage');
    return jsonDecode(value) as Map<String,dynamic>;
  }finally{client.close(force:true);}
}
Future<void> publish(String name,[Map<String,dynamic> value=const {'ok':true}])async{
  await coordination(name,send:value);
  print('PF_MULTI_NATIVE_STEP: $name');
}
Future<Map<String,dynamic>> awaitStage(WidgetTester t,String name,{int seconds=100})async{
  final stop=DateTime.now().add(Duration(seconds:seconds));
  do{
    final value=await coordination(name);
    if(value!=null)return value;
    await t.pump(const Duration(milliseconds:150));
    await Future<void>.delayed(const Duration(milliseconds:250));
  }while(DateTime.now().isBefore(stop));
  fail('CI multi-client barrier timeout: $name');
}
Future<void> multiClient(WidgetTester t,Map<String,dynamic> data,PresentFlowApi api,Identity host,
    Map<String,dynamic> deck,Map<String,dynamic> workshop)async{
  final slides=List<String>.from(deck['slides'] as List);
  final ws=List<String>.from(workshop['slides'] as List);
  await tap(t,find.text('Tham gia phiên khác'),'cross return to join');
  await tap(t,find.text('Tôi là người trình bày'),'cross presenter');
  await login(t,data['host'] as String);
  await openRoomAndStart(t,workshop);
  final wid=await activeSession(api,host,workshop),wcode=await invite(t);
  await publish('native-room',{'id':wid,'code':wcode});
  final browser=await awaitStage(t,'browser-ready');
  final aid=browser['id'] as String,acode=browser['code'] as String;
  expect(aid==wid,false);
  // The other room has active Web participants before this native UI command.
  await tap(t,key('jump-${ws[3]}'),'cross native workshop jump');
  await seen(t,find.text('Sequence 1'),'cross native workshop committed');
  expect((await api.snapshot(host,wid)).released.map((s)=>s.ordinal),[1,7]);
  await shot(t,'multi-native-01-workshop-presenter');
  await publish('native-workshop-moved');
  await awaitStage(t,'workshop-observed');
  // Leave presenter workspace, not the running Workshop session.
  await hostBackAndLogout(t);
  await join(t,acode,'Cross native attendee');
  await seen(t,key('participant-stage-${slides[0]}'),'cross education initial');
  await publish('native-joined');
  await awaitStage(t,'education-advanced');
  await seen(t,key('participant-stage-${slides[1]}'),'cross web next reaches Android');
  await seen(t,find.text('Sequence 1'),'cross education sequence one');
  await selectRelease(t,1);
  await seen(t,key('participant-stage-${slides[0]}'),'cross independent review');
  await seen(t,find.text('Mini Live · Slide 2'),'cross mini live two');
  expect(key('released-3'),findsNothing);
  expect(find.textContaining('PRIVATE_NOTES'),findsNothing);
  await shot(t,'multi-native-02-review');
  await tap(t,find.text('Ghi chú'),'cross native note');
  await seen(t,key('note-input'),'cross note loaded');
  await enter(t,'note-input','Cross native baseline');
  await waitFor(t,()=>find.text('Version 1').evaluate().isNotEmpty&&find.text('Đã lưu').evaluate().isNotEmpty,'cross baseline saved');
  await publish('native-review');
  await awaitStage(t,'offline-ready');
  // Real TCP bridge closed all Android sockets and refuses new connections.
  await waitFor(t,()=>find.textContaining('Mất kết nối — bản gần nhất').evaluate().isNotEmpty,'cross real Android offline',seconds:40);
  expect(find.text('Sequence 1'),findsOneWidget);
  expect(find.text('Mini Live · Slide 2'),findsOneWidget);
  await enter(t,'note-input','Cross native offline draft');
  await seen(t,find.text('Bản nháp ngoại tuyến'),'cross offline draft retained');
  expect(t.widget<TextField>(key('note-input')).controller!.text=='Cross native offline draft',true);
  await shot(t,'multi-native-03-offline-draft');
  await publish('native-draft');
  await awaitStage(t,'online-ready');
  await waitFor(t,()=>find.text('Đã kết nối realtime').evaluate().isNotEmpty&&
    find.text('Sequence 4').evaluate().isNotEmpty&&find.text('Mini Live · Slide 7').evaluate().isNotEmpty,'cross reconnect missed events',seconds:50);
  expect(key('released-3'),findsNothing);
  expect(find.text('Ghi chú riêng · Slide 1'),findsOneWidget);
  expect(t.widget<TextField>(key('note-input')).controller!.text=='Cross native offline draft',true);
  await waitFor(t,()=>find.text('Version 2').evaluate().isNotEmpty&&find.text('Đã lưu').evaluate().isNotEmpty,'cross draft flushed after reconnect',seconds:40);
  await shot(t,'multi-native-04-recovered-draft');
  await tap(t,find.text('Go Live — Về bài trình chiếu'),'cross go live');
  await seen(t,key('participant-stage-${slides[3]}'),'cross follows slide seven');
  expect(key('pinned-mini'),findsNothing);
  expect(find.textContaining('PRIVATE_NOTES'),findsNothing);
  await shot(t,'multi-native-05-go-live');
  await publish('native-recovered');
  await awaitStage(t,'education-ended');
  await seen(t,find.text('Phiên trình chiếu đã kết thúc'),'cross native terminal');
  expect(key('note-input'),findsNothing);
  expect(key('pinned-mini'),findsNothing);
  await shot(t,'multi-native-06-ended');
  await publish('native-ended');
  await awaitStage(t,'browser-finished');
  expect(t.takeException(),isNull);
  print('PF_MULTI_NATIVE_PASS: workshop UI command, concurrent education review, TCP loss, event gap, draft recovery and terminal');
}


Future<void> nativeAuthoring(WidgetTester t,Map<String,dynamic> data,PresentFlowApi api,Identity host,Map<String,dynamic> education,Map<String,dynamic> workshop)async{
  final room=workshop['room'] as String;
  final edu=education['room'] as String;
  final passed=<String>[];
  void mark(String id){passed.add(id);print('PF_NATIVE_AUTHOR_CASE_PASS '+id);}
  Future<void> outline()async{
    if(key('author-outline-tab').evaluate().isNotEmpty)await tap(t,key('author-outline-tab'),'author outline');
  }
  Future<void> edit()async{
    if(key('author-edit-tab').evaluate().isNotEmpty)await tap(t,key('author-edit-tab'),'author edit');
  }
  Future<void> preview()async{
    if(key('author-preview-tab').evaluate().isNotEmpty)await tap(t,key('author-preview-tab'),'author preview');
    await seen(t,key('author-preview'),'native preview');
    await t.ensureVisible(key('author-preview'));await t.pump();
    final size=t.getSize(key('author-preview'));
    expect((size.width/size.height-16/9).abs()<.03,true);
  }
  Future<int> saved(int prior)async{
    var version=0;
    await waitFor(t,(){
      if(key('author-status').evaluate().length!=1)return false;
      final text=t.widget<Text>(key('author-status')).data!;
      final n=RegExp(r'· v(\d+) · Đã lưu$').firstMatch(text);
      version=int.tryParse(n?.group(1)??'0')??0;
      return version>prior;
    },'authoring saved server version',seconds:45);
    return version;
  }
  Future<void> catalog(String r)async{
    await tap(t,key('room-'+r),'choose author room');
    await tap(t,key('open-authoring'),'open authoring catalog');
    await seen(t,key('draft-new-title'),'authoring catalog');
    await waitFor(t,()=>find.widgetWithText(OutlinedButton,'Tải lại revision').evaluate().isNotEmpty&&
      actionable(t,find.widgetWithText(OutlinedButton,'Tải lại revision')),'catalog ready');
  }
  Future<void> create(String title)async{
    await enter(t,'draft-new-title',title);
    await tap(t,key('draft-create'),'create draft');
    await seen(t,key('author-status'),'editor opened');
  }
  Future<void> approve()async{
    await tap(t,key('author-approve'),'review approval');
    await tap(t,find.text('Xác nhận duyệt'),'explicit approve');
    await seen(t,key('author-clone'),'approved readonly');
  }
  Future<void> back()async{
    await tap(t,find.byTooltip('Về danh sách bản nháp'),'back to catalog');
    await seen(t,key('draft-new-title'),'catalog returned');
  }
  Future<void> leaveCatalog()async{
    await tap(t,find.byType(BackButton),'return room workspace');
    await seen(t,key('open-authoring'),'workspace returned');
  }
  // Existing cross-client suite ends in participant terminal.
  await tap(t,find.text('Tham gia phiên khác'),'author return');
  await tap(t,find.text('Tôi là người trình bày'),'author presenter');
  await login(t,data['host'] as String);
  await catalog(room);
  await shot(t,'author-native-01-catalog');
  await create('Native Product Roadmap');
  expect(t.widget<OutlinedButton>(key('author-approve')).onPressed,isNull);
  final first=(await api.draftPage(host,room)).revisions.singleWhere((r)=>r.title=='Native Product Roadmap');
  expect(first.count,0);
  final id=first.id;
  await shot(t,'author-native-02-empty');
  mark('FE-01');

  await tap(t,key('author-add'),'manual slide');
  await edit();
  await enter(t,'author-slide-title','Giới thiệu sản phẩm');
  await enter(t,'author-slide-body','Roadmap sản phẩm và nhu cầu khách hàng');
  await enter(t,'author-notes','SYNTHETIC_NATIVE_PRIVATE');
  var version=await saved(1);
  var d=await api.draft(host,room,id);
  expect(d.meta.version,version);
  expect(d.slides.single.title,'Giới thiệu sản phẩm');
  expect(d.slides.single.notes,'SYNTHETIC_NATIVE_PRIVATE');
  final retained=d.slides.first.id;
  await shot(t,'author-native-03-manual');
  mark('FE-02');

  await outline();
  await enter(t,'author-paste','Vấn đề\nThiếu thời gian\n---\nThảo luận\nCâu hỏi khách hàng');
  await tap(t,key('author-paste-apply'),'paste text slides');
  await saved(version);d=await api.draft(host,room,id);version=d.meta.version;
  expect(d.slides.length,3);
  await outline();await tap(t,key('author-slide-2'),'select third slide');
  await edit();
  final dropdown=find.byType(DropdownButtonFormField<String>);
  await tap(t,dropdown,'choose template');
  await tap(t,find.text('Quiz placeholder').last,'quiz template');
  await outline();await tap(t,key('author-up'),'reorder quiz');
  version=await saved(version);d=await api.draft(host,room,id);
  expect(d.slides.map((s)=>s.title),['Giới thiệu sản phẩm','Thảo luận','Vấn đề']);
  expect(d.slides.first.id,retained);expect(d.slides[1].template,'quiz');
  await preview();
  expect(find.descendant(of:key('author-preview'),matching:find.textContaining('SYNTHETIC_NATIVE_PRIVATE')),findsNothing);
  expect(t.takeException(),isNull);
  await shot(t,'author-native-04-preview');
  mark('FE-03');

  // Actual competing request with the same owner and stale native snapshot.
  final rows=d.slides.toList();
  rows[1]=rows[1].edit(body:'Server competing edit');
  final remote=await api.saveDraft(host,DraftEdit.open(d).edit(slides:rows));
  await edit();await enter(t,'author-slide-body','Native local conflict');
  await seen(t,key('author-check'),'stale save paused');
  expect(t.widget<OutlinedButton>(key('author-approve')).onPressed,isNull);
  await tap(t,key('author-check'),'fetch authoritative version');
  await seen(t,find.text('So sánh phiên bản'),'compare versions');
  expect(find.text('Native local conflict'),findsOneWidget);
  expect(find.text('Server competing edit'),findsOneWidget);
  await shot(t,'author-native-05-conflict');
  await tap(t,key('author-keep-local'),'explicit rebase');
  await tap(t,find.widgetWithText(FilledButton,'Giữ nội dung local'),'confirm local');
  expect((await api.draft(host,room,id)).meta.version,remote.meta.version);
  await tap(t,key('author-save'),'manual save after rebase');
  version=await saved(remote.meta.version);
  d=await api.draft(host,room,id);expect(d.slides[1].body,'Native local conflict');
  mark('FE-04');

  // The existing real TCP proxy refuses Android connections; no network mock.
  await publish('authoring-offline');await awaitStage(t,'authoring-offline-ready');
  await edit();await enter(t,'author-slide-body','Native offline draft');
  await seen(t,key('author-check'),'actual offline save paused');
  expect(t.widget<TextField>(key('author-slide-body')).controller!.text,'Native offline draft');
  await shot(t,'author-native-06-offline');
  await publish('authoring-offline-retained');await awaitStage(t,'authoring-online-ready');
  expect((await api.draft(host,room,id)).meta.version,version);
  await tap(t,key('author-check'),'check after reconnect');
  await seen(t,find.textContaining('Cần lưu thủ công'),'manual retry required');
  await tap(t,key('author-save'),'explicit offline retry');
  version=await saved(version);d=await api.draft(host,room,id);
  expect(d.slides[1].body,'Native offline draft');
  await shot(t,'author-native-07-recovered');
  mark('FE-05');

  final before=await api.workspace(host);
  await approve();d=await api.draft(host,room,id);
  expect(d.meta.approved,true);expect((await api.workspace(host)).sessions.map((s)=>s.id),(before.sessions.map((s)=>s.id)));
  await edit();
  expect(t.widget<TextField>(key('author-slide-title')).enabled,false);
  await shot(t,'author-native-08-approved');
  final live=await api.start(host,room,id);
  final pinned=await api.snapshot(host,live.snapshot.sessionId);
  await tap(t,key('author-clone'),'clone immutable approved revision');
  await seen(t,key('author-approve'),'cloned draft');
  final cloned=(await api.draftPage(host,room)).revisions.singleWhere((r)=>r.source==id);
  expect(cloned.version,1);expect(cloned.approved,false);
  final cd=await api.draft(host,room,cloned.id);
  expect(cd.slides.every((s)=>!d.slides.any((x)=>x.id==s.id)),true);
  await enter(t,'author-deck-title','Native Roadmap revised');
  await saved(1);
  await shot(t,'author-native-09-clone');
  await approve();
  final after=await api.snapshot(host,live.snapshot.sessionId);
  expect(after.seq,pinned.seq);expect(after.current!.id,pinned.current!.id);expect(after.current!.body,pinned.current!.body);
  expect((await api.draft(host,room,id)).meta.approved,true);
  expect((await api.draft(host,room,id)).meta.title,d.meta.title);
  await api.end(host,live.snapshot.sessionId,HostCommand.end(after.seq));
  mark('FE-06');

  await back();
  await create('Remove native draft');
  final removed=(await api.draftPage(host,room)).revisions.singleWhere((r)=>r.title=='Remove native draft');
  await outline();await tap(t,key('author-delete'),'versioned delete draft');
  await tap(t,find.text('Xác nhận xóa'),'confirm draft deletion');
  await seen(t,key('draft-new-title'),'catalog after deletion');
  await expectLater(api.draft(host,room,removed.id),throwsA(isA<ApiFailure>().having((e)=>e.status,'status',404)));
  await leaveCatalog();
  await catalog(edu);await create('TicketBox — Native Authoring');
  await outline();await enter(t,'author-paste','TicketBox\nGiữ ghế an toàn\n---\nTransaction\nXác nhận đặt chỗ');
  await tap(t,key('author-paste-apply'),'education paste');
  await saved(1);
  final ed=(await api.draftPage(host,edu)).revisions.singleWhere((r)=>r.title=='TicketBox — Native Authoring');
  expect(ed.count,2);
  await preview();await shot(t,'author-native-10-education');
  mark('FE-07');

  if(const bool.fromEnvironment('PF_NATIVE_PPTX_IMPORT_ENABLED')){
    // Real UI and backend/parser. Only the OS picker channel returns synthetic
    // selected bytes in this deterministic device test. Actual OS picker still
    // requires a separate manual/device acceptance; never claim it here.
    final messenger=TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    var chosen=base64Decode(data['pptxEducation'] as String);
    // Flutter turns failures inside a channel handler into PlatformExceptions.
    // Check the invocation after the gesture, outside the guarded tap callback.
    final pickerCalls=<String>[];
    messenger.setMockMethodCallHandler(pptxPickerChannel,(call)async{
      pickerCalls.add(call.method);
      return chosen;
    });
    final passedImports=<String>[];
    void markImport(String id){passedImports.add(id);print('PF_NATIVE_PPTX_CASE_PASS '+id);}
    Future<void> openImport()async{
      await outline();await tap(t,key('open-pptx-import'),'open private import');
      await seen(t,key('pptx-pick'),'import file selection');
    }
    Future<void> selectFile(String label)async{
      pickerCalls.clear();
      await tap(t,key('pptx-pick'),label);
      expect(pickerCalls,['pickPptx']);
      await seen(t,find.text('Đã chọn tệp · ${chosen.length} bytes'),'selected PPTX byte count');
      expect(t.widget<FilledButton>(key('pptx-upload')).onPressed,isNotNull);
    }
    Future<void> upload()async{
      await selectFile('select synthetic file via picker seam');
      await tap(t,key('pptx-upload'),'upload real PPTX');
      await waitFor(t,()=>key('pptx-preview').evaluate().isNotEmpty,'real parser review',seconds:65);
    }
    Future<void> capturePreview(String name)async{
      await t.ensureVisible(key('pptx-preview'));await t.pump();
      final size=t.getSize(key('pptx-preview'));expect((size.width/size.height-16/9).abs()<.03,true);
      await shot(t,name);
    }
    Future<void> confirmApply()async{
      await tap(t,key('pptx-confirm'),'confirm review and fidelity');
      await tap(t,key('pptx-apply'),'explicit apply');
      await seen(t,key('author-status'),'return draft after apply');
    }
    try{
      var before=await api.draft(host,edu,ed.id);
      await openImport();await upload();
      expect(find.text('Không giữ nguyên bố cục.'),findsOneWidget);
      expect(find.text('SYNTHETIC_PRIVATE_NOTE'),findsOneWidget);
      expect((await api.draft(host,edu,ed.id)).meta.version,before.meta.version);
      expect((await api.getImport(host,before))!.slides.length,2);
      await capturePreview('pptx-native-01-review');
      markImport('NI-01');
      expect(t.widget<FilledButton>(key('pptx-apply')).onPressed,isNull);
      await confirmApply();await saved(before.meta.version);
      var imported=await api.draft(host,edu,ed.id);
      expect(imported.slides.length,4);expect(imported.slides.first.id,before.slides.first.id);
      expect(imported.slides[2].title,'TicketBox — Giữ ghế');
      expect(imported.meta.approved,false);expect(await api.getImport(host,imported),isNull);
      await outline();await shot(t,'pptx-native-02-applied');
      markImport('NI-02');

      chosen=base64Decode(data['pptxWorkshop'] as String);
      await openImport();await upload();
      final staleBase=imported;
      imported=await api.saveDraft(host,DraftEdit.open(imported).edit(title:'Concurrent import edit'));
      await tap(t,key('pptx-refresh'),'refresh after competing draft write');
      await seen(t,find.textContaining('Bản import không còn khớp phiên bản'),'stale import blocked');
      expect(t.widget<FilledButton>(key('pptx-apply')).onPressed,isNull);
      await t.ensureVisible(find.textContaining('Bản import không còn khớp phiên bản'));await shot(t,'pptx-native-03-stale');
      await tap(t,key('pptx-cancel'),'cancel stale candidate');
      await tap(t,find.text('Xác nhận hủy import'),'confirm cancel');
      await seen(t,key('pptx-pick'),'cancelled import');
      expect(await api.getImport(host,imported),isNull);expect(imported.meta.version,staleBase.meta.version+1);
      await upload();await tap(t,key('pptx-replace'),'explicit replace mode');await confirmApply();
      await saved(imported.meta.version);
      imported=await api.draft(host,edu,ed.id);
      expect(imported.slides.map((s)=>s.title),['Product Workshop','Thảo luận giải pháp']);
      expect(imported.meta.title,'Concurrent import edit');expect(imported.meta.approved,false);
      markImport('NI-03');

      chosen=base64Decode('bm90IGEgcHB0eA==');
      await openImport();
      await selectFile('select malformed synthetic PPTX');
      await tap(t,key('pptx-upload'),'reject malformed actual bytes');
      await seen(t,find.textContaining('PPTX_INVALID_ZIP'),'stable parser rejection');
      await shot(t,'pptx-native-04-rejected');
      expect(await api.getImport(host,imported),isNull);
      expect((await api.draft(host,edu,ed.id)).meta.version,imported.meta.version);
      await tap(t,find.byType(BackButton),'return from import');
      await seen(t,key('author-status'),'draft remains available');
      expect(t.takeException(),isNull);
      markImport('NI-04');
      expect(passedImports,['NI-01','NI-02','NI-03','NI-04']);
      print('PF_NATIVE_PPTX_PASS: 4 cases, 4 screenshots, real parser and backend; synthetic picker seam');
    }finally{messenger.setMockMethodCallHandler(pptxPickerChannel,null);}
  }

  final foreign=await api.authenticateTeacher(data['foreign'] as String);
  try{
    await expectLater(api.draft(foreign,room,id),throwsA(isA<ApiFailure>().having((e)=>e.status,'status',404)));
  }finally{foreign.clear();}
  await back();await leaveCatalog();
  await tap(t,find.byTooltip('Đăng xuất'),'author logout');
  await seen(t,key('access-token'),'entry after authoring logout');
  expect(key('author-status'),findsNothing);expect(find.textContaining('SYNTHETIC_NATIVE_PRIVATE'),findsNothing);
  expect(t.takeException(),isNull);
  mark('FE-08');
  expect(passed,List.generate(8,(i)=>'FE-0'+(i+1).toString()));
  await publish('authoring-finished');
  print('PF_NATIVE_AUTHORING_PASS: 8 cases, 10 screenshots, real backend, TCP loss, pinned revision');
}

void main(){
  // Dart top-level variables are lazy: initialize eagerly BEFORE testWidgets
  // can install the default widget binding and its HTTP mock.
  binding=IntegrationTestWidgetsFlutterBinding.ensureInitialized();
  print('PF_DEVICE_BINDING: IntegrationTestWidgetsFlutterBinding initialized');
  testWidgets('Android native education and product workshop end-to-end with real backend',(t)async{
    expect(TestWidgetsFlutterBinding.instance,same(binding));
    final data=await fixture();
    final deck=data['deck'] as Map<String,dynamic>,workshop=data['notesDeck'] as Map<String,dynamic>;
    final slides=List<String>.from(deck['slides'] as List);
    final workshopSlides=List<String>.from(workshop['slides'] as List);
    final api=PresentFlowApi(origin,allowDevelopmentHttp:true);
    final host=await api.authenticateTeacher(data['host'] as String);
    Identity? other;
    var surfaceReady=false;
    // E2E uses one deterministic input transport; native IME is tested independently.
    binding.testTextInput.register();
    try{
      final w=await api.workspace(host);
      expect(w.rooms.any((r)=>r.id==deck['room']),true);
      expect(w.rooms.any((r)=>r.id==workshop['room']),true);
      print('PF_DEVICE_CHECK: authenticated companion workspace contains both seeded rooms');
      app.main();await t.pump();
      await binding.convertFlutterSurfaceToImage();surfaceReady=true;await t.pump();
      await seen(t,find.text('Không gian trình chiếu'),'entry');
      await shot(t,'01-native-entry');
      await enter(t,'access-token',data['unentitled'] as String);
      await tap(t,find.widgetWithText(FilledButton,'Kết nối người trình bày'),'denied presenter');
      await seen(t,find.text('Bạn không có quyền thực hiện thao tác này.'),'denied message');
      print('PF_DEVICE_CHECK: unentitled presenter denied');
      await shot(t,'diagnostic-denied-presenter');
      await login(t,data['host'] as String);
      await seen(t,find.text('Lớp SE01'),'education room');
      await shot(t,'02-native-workspace');
      await openRoomAndStart(t,deck);
      final id=await activeSession(api,host,deck);
      final code=await invite(t);
      await seen(t,key('speaker-notes'),'private presenter notes');
      expect(find.text('PRIVATE_NOTES_1'),findsOneWidget);
      await shot(t,'03-education-presenter');
      await tap(t,find.text('Tiếp ›'),'next slide');
      await seen(t,find.text('Sequence 1'),'next committed');
      await tap(t,key('jump-${slides[3]}'),'jump slide seven');
      await seen(t,find.text('Sequence 2'),'jump committed');
      final after=await api.snapshot(host,id);
      expect(after.released.map((s)=>s.ordinal),[1,2,7]);
      await hostBackAndLogout(t);
      await enter(t,'join-code','AAAAAAAAAAAA');await enter(t,'display-name','Education attendee');
      await tap(t,find.widgetWithText(FilledButton,'Tham gia phiên'),'invalid code');
      await seen(t,find.text('Mã không hợp lệ, hết hạn hoặc phiên đã kết thúc.'),'invalid code denied');
      await join(t,code,'Education attendee');
      await seen(t,key('participant-stage-${slides[3]}'),'late join slide seven');
      expect(key('released-3'),findsNothing);
      expect(find.textContaining('PRIVATE_NOTES'),findsNothing);
      await shot(t,'04-education-late-join');
      await selectRelease(t,1);
      await seen(t,key('participant-stage-${slides[0]}'),'review slide one');
      await seen(t,find.text('Mini Live · Slide 7'),'mini slide seven');
      await api.move(host,id,HostCommand.move(2,Move.jump,target:slides[1]));
      await seen(t,find.text('Mini Live · Slide 2'),'real realtime update');
      expect(key('participant-stage-${slides[0]}'),findsOneWidget);
      await shot(t,'05-independent-review');
      await tap(t,find.text('Ghi chú'),'notes tab');
      await seen(t,key('note-input'),'note loaded');
      await enter(t,'note-input','Education private note');
      await waitFor(t,()=>find.text('Version 1').evaluate().isNotEmpty&&find.text('Đã lưu').evaluate().isNotEmpty,'server acknowledged autosave');
      await shot(t,'06-education-note-saved');
      await tap(t,find.text('Go Live — Về bài trình chiếu'),'go live');
      await seen(t,key('participant-stage-${slides[1]}'),'follow slide two');
      await api.end(host,id,HostCommand.end(3));
      await seen(t,find.text('Phiên trình chiếu đã kết thúc'),'education ended');
      expect(key('note-input'),findsNothing);expect(key('pinned-mini'),findsNothing);
      await tap(t,find.text('Tham gia phiên khác'),'return to join');
      await tap(t,find.text('Tôi là người trình bày'),'switch presenter');
      await login(t,data['host'] as String);
      await seen(t,find.text('Workshop sản phẩm'),'non-education workshop room');
      await openRoomAndStart(t,workshop);
      final wid=await activeSession(api,host,workshop);
      final wcode=await invite(t);
      await shot(t,'07-workshop-presenter');
      // FIX-08/10: exercise the actual presenter ExpansionTile against the
      // workshop's two real server resources, independent of UUID ordering.
      final workshopPresenter=await api.presenter(host,wid);
      expect(workshopPresenter.current.assets.length,2);
      final expandedId=workshopPresenter.current.assets.last;
      final extra=key('host-material-$expandedId');
      final header=find.descendant(of:extra,matching:find.byType(ListTile));
      final resource=find.descendant(of:extra,matching:key(expandedId));
      final isText=(workshop['attachments'] as List).first==expandedId;
      final loaded=isText
        ?find.descendant(of:resource,matching:find.textContaining('<script>không thực thi</script>'))
        :find.descendant(of:resource,matching:find.byType(Image));
      expect(resource,findsNothing);
      expect(t.takeException(),isNull);
      await tap(t,header,'expand presenter resource');
      await seen(t,loaded,'authorized presenter resource bytes');
      await t.ensureVisible(resource);await t.pump(const Duration(milliseconds:400));
      expect(find.descendant(of:resource,matching:find.text('Không thể hiển thị ảnh.')),findsNothing);
      expect(t.takeException(),isNull);
      await shot(t,'diagnostic-workshop-resource-open');
      await tap(t,header,'collapse presenter resource');
      await waitFor(t,()=>resource.evaluate().isEmpty,'collapsed resource hidden');
      await t.ensureVisible(header);await t.pump(const Duration(milliseconds:300));
      expect(t.takeException(),isNull);
      await shot(t,'diagnostic-workshop-resource-closed');
      await tap(t,header,'reopen presenter resource');
      await seen(t,loaded,'authorized presenter resource reopened');
      await tap(t,header,'close reopened presenter resource');
      await waitFor(t,()=>resource.evaluate().isEmpty,'reclosed resource hidden');
      expect(t.takeException(),isNull);
      print('PF_DEVICE_CHECK: presenter resources expanded collapsed and reopened');
      await hostBackAndLogout(t);
      await join(t,wcode,'Workshop attendee');
      await seen(t,key('participant-stage-${workshopSlides[0]}'),'workshop live');
      expect(find.textContaining('Product Roadmap'),findsWidgets);
      await tap(t,find.text('Tài liệu'),'materials tab');
      await seen(t,find.text('2 tài nguyên'),'released material list');
      // API ordering is by UUID; inspect both authorized resources without
      // assuming which is the text attachment.
      var foundText=false;
      for(var n=1;n<=2;n++){
        await tap(t,key('material-$n'),'material $n');
        await waitFor(t,()=>find.textContaining('<script>không thực thi</script>').evaluate().isNotEmpty||
          find.byType(Image).evaluate().isNotEmpty,'material bytes');
        if(find.textContaining('<script>không thực thi</script>').evaluate().isNotEmpty){
          foundText=true;await shot(t,'08-workshop-released-text');
        }
      }
      expect(foundText,true);
      await tap(t,find.text('Ghi chú'),'workshop notes');
      await seen(t,key('note-input'),'workshop note loaded');
      await enter(t,'note-input','Workshop feedback draft');
      await waitFor(t,()=>find.text('Version 1').evaluate().isNotEmpty&&find.text('Đã lưu').evaluate().isNotEmpty,'workshop note stored');
      final guest=await api.join(wcode,'Second independent attendee');other=guest.identity;
      expect((await api.note(other,wid,workshopSlides[0])).body,'');
      await expectLater(api.slide(other,wid,workshopSlides[2]),throwsA(isA<ApiFailure>().having((e)=>e.status,'locked',404)));
      await api.move(host,wid,HostCommand.move(0,Move.jump,target:workshopSlides[3]));
      await seen(t,find.text('Mini Live · Slide 7'),'workshop mini realtime');
      expect(t.widget<TextField>(key('note-input')).controller!.text,'Workshop feedback draft');
      await shot(t,'09-workshop-private-review');
      await api.end(host,wid,HostCommand.end(1));
      await seen(t,find.text('Phiên trình chiếu đã kết thúc'),'workshop ended');
      expect(key('note-input'),findsNothing);expect(key('pinned-mini'),findsNothing);
      await shot(t,'10-workshop-ended');
      expect(t.takeException(),isNull);
      if(const bool.fromEnvironment('PF_MULTI_CLIENT'))await multiClient(t,data,api,host,deck,workshop);
      print('PF_DEVICE_PASS: education and product workshop real native UI, auth, release, realtime, notes, materials, terminal');
      if(const bool.fromEnvironment('PF_NATIVE_AUTHORING_ENABLED'))await nativeAuthoring(t,data,api,host,deck,workshop);
    }catch(_){
      if(surfaceReady){
        try{await shot(t,'diagnostic-failure-state');}catch(_){print('PF_DEVICE_DIAGNOSTIC: failure screenshot unavailable');}
      }
      rethrow;
    }finally{
      other?.clear();host.clear();api.close();
      await clearInputFocus(t);
      await t.pumpWidget(const SizedBox.shrink());await t.pump();
      binding.testTextInput.unregister();
    }
  },timeout:const Timeout(Duration(minutes:16)));
}
