import 'dart:io';
import 'dart:ui' as ui;
import 'package:material_ui/material_ui.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:presentflow_mobile/main.dart';
import 'package:presentflow_mobile/domain/models.dart';
import 'support/fixture_api.dart';

const boundaryKey=ValueKey('capture-root');
final evidence=Platform.environment['PF_WIDGET_EVIDENCE'];
String? fontFamily;
Future<void> capture(WidgetTester tester,String name)async{
  if(evidence==null)return;
  await tester.pump();
  final boundary=tester.renderObject<RenderRepaintBoundary>(find.byKey(boundaryKey));
  await tester.runAsync(()async{
    final image=await boundary.toImage(pixelRatio:1);
    try{
      final bytes=await image.toByteData(format:ui.ImageByteFormat.png);
      if(bytes==null)throw StateError('No PNG bytes');
      final dir=Directory(evidence!);await dir.create(recursive:true);
      await File('${dir.path}/$name.png').writeAsBytes(bytes.buffer.asUint8List(bytes.offsetInBytes,bytes.lengthInBytes));
    }finally{image.dispose();}
  });
}
Future<void> setupPhone(WidgetTester t,{double width=390,double height=844})async{
  t.view.physicalSize=Size(width,height);t.view.devicePixelRatio=1;
  addTearDown(t.view.resetPhysicalSize);addTearDown(t.view.resetDevicePixelRatio);
  addTearDown(t.view.resetViewInsets);
}
Future<void> settle(WidgetTester t)async{await t.pump();await t.pump(const Duration(milliseconds:250));await t.pump();}
Future<void> tap(WidgetTester t,Finder f)async{
  await t.ensureVisible(f);await t.tap(f);await settle(t);
}
Future<void> boot(WidgetTester t,FixtureApi api)async{
  await t.pumpWidget(RepaintBoundary(key:boundaryKey,child:PresentFlowApp(api:api,links:api.factory,testFontFamily:fontFamily)));
  await settle(t);
}
Future<void> stop(WidgetTester t,FixtureApi api)async{
  await t.pumpWidget(const SizedBox.shrink());await settle(t);api.close();
}
Future<void> join(WidgetTester t,FixtureApi api)async{
  await boot(t,api);
  await tap(t,find.text('Tôi là người tham gia — Vào phiên'));
  await t.enterText(find.byKey(const ValueKey('join-code')),code);
  await t.enterText(find.byKey(const ValueKey('display-name')),'Người tham gia A');
  await tap(t,find.widgetWithText(FilledButton,'Tham gia phiên'));
  await settle(t);
}
Future<void> scrollTo(WidgetTester t,Finder f,{Finder? scrollable})async{
  if(f.evaluate().isEmpty){
    final target=scrollable??find.byType(Scrollable).first;
    t.state<ScrollableState>(target).position.jumpTo(0);await settle(t);
    if(f.evaluate().isEmpty)await t.scrollUntilVisible(f,250,scrollable:target,maxScrolls:25);
  }else{await t.ensureVisible(f);}
  await settle(t);
}
void main(){
  setUpAll(()async{
    final font=Platform.environment['PF_WIDGET_FONT'];
    if(font!=null&&File(font).existsSync()){
      final loader=FontLoader('FixtureSans')..addFont(File(font).readAsBytes().then(ByteData.sublistView));
      await loader.load();fontFamily='FixtureSans';
    }
  });
  testWidgets('Unconfigured native app fails closed on 375px phone',(t)async{
    await setupPhone(t,width:375,height:812);
    await t.pumpWidget(const PresentFlowApp());await t.pumpAndSettle();
    expect(find.byKey(const ValueKey('session-unavailable')),findsOneWidget);
    expect(find.text('Bắt đầu trình chiếu'),findsNothing);expect(t.takeException(),isNull);
  });
  testWidgets('Native login denial, dashboard, create room, start and presenter retry/end',(t)async{
    await setupPhone(t,width:768,height:1024);final api=FixtureApi();
    try{
      await boot(t,api);await capture(t,'01-teacher-login-tablet');
      await t.enterText(find.byKey(const ValueKey('access-token')),'wrong');
      await tap(t,find.text('Kết nối người trình bày'));expect(find.text('Bạn không có quyền thực hiện thao tác này.'),findsOneWidget);
      await t.enterText(find.byKey(const ValueKey('access-token')),'teacher.test.token');
      await tap(t,find.text('Kết nối người trình bày'));await settle(t);
      expect(find.text('Không gian trình chiếu'),findsOneWidget);await capture(t,'02-teacher-dashboard-tablet');
      await scrollTo(t,find.byKey(const ValueKey('room-name')));
      await t.enterText(find.byKey(const ValueKey('room-name')),'Phòng mới');
      await tap(t,find.text('Tạo phòng'));await settle(t);
      await scrollTo(t,find.byKey(const ValueKey('room-$userId')));expect(find.text('Phòng mới'),findsOneWidget);
      await tap(t,find.byKey(const ValueKey('room-$roomId')));
      await scrollTo(t,find.byKey(const ValueKey('revision-$revisionId')));await tap(t,find.byKey(const ValueKey('revision-$revisionId')));
      await scrollTo(t,find.text('Bắt đầu trình chiếu'));await tap(t,find.text('Bắt đầu trình chiếu'));
      await t.pumpAndSettle();expect(find.text('Presenter'),findsOneWidget);
      await tap(t,find.text('Mời tham gia'));expect(find.byKey(const ValueKey('host-join-code')),findsOneWidget);await capture(t,'03-presenter-invite');
      await tap(t,find.text('Mời tham gia'));
      await scrollTo(t,find.byKey(const ValueKey('speaker-notes')));expect(find.text('PRIVATE_NOTES_1'),findsOneWidget);
      await capture(t,'04-presenter-private-notes');
      api.dropNext=true;
      await scrollTo(t,find.text('Tiếp ›'));await tap(t,find.text('Tiếp ›'));
      await scrollTo(t,find.text('Thử lại lệnh'));expect(api.seq,1);expect(api.commands.length,1);
      await tap(t,find.text('Thử lại lệnh'));await settle(t);
      expect(api.commands.length,2);expect(api.commands.first.id,api.commands.last.id);
      expect(api.seq,1);expect(find.text('Sequence 1'),findsOneWidget);
      await scrollTo(t,find.byKey(ValueKey('jump-${slideIds[3]}')));await tap(t,find.byKey(ValueKey('jump-${slideIds[3]}')));
      expect(api.released,[0,1,3].toSet());expect(api.seq,2);
      await scrollTo(t,find.text('Kết thúc phiên'));await tap(t,find.text('Kết thúc phiên'));await t.pumpAndSettle();
      await tap(t,find.text('Hủy'));expect(api.ended,false);
      await tap(t,find.text('Kết thúc phiên'));await t.pumpAndSettle();await tap(t,find.text('Xác nhận kết thúc'));await t.pumpAndSettle();
      expect(api.ended,true);expect(find.byKey(const ValueKey('speaker-notes')),findsNothing);
      expect(find.byKey(const ValueKey('host-join-code')),findsNothing);
      await capture(t,'05-host-ended');expect(t.takeException(),isNull);
    }finally{await stop(t,api);}
  });
  testWidgets('Native join, independent review, pinned mini, keyboard collapse, notes conflict, material empty and terminal cleanup',(t)async{
    await setupPhone(t);final api=FixtureApi();
    try{
      await boot(t,api);await tap(t,find.text('Tôi là người tham gia — Vào phiên'));
      await capture(t,'06-join-phone');
      await t.enterText(find.byKey(const ValueKey('join-code')),'AAAAAAAAAAAA');
      await t.enterText(find.byKey(const ValueKey('display-name')),'Người tham gia A');
      await tap(t,find.widgetWithText(FilledButton,'Tham gia phiên'));expect(find.text('Mã không hợp lệ, hết hạn hoặc phiên đã kết thúc.'),findsOneWidget);
      await t.enterText(find.byKey(const ValueKey('join-code')),code);
      await tap(t,find.widgetWithText(FilledButton,'Tham gia phiên'));await settle(t);
      expect(find.text('Follow Live'),findsOneWidget);await capture(t,'07-follow-phone');
      await scrollTo(t,find.byKey(const ValueKey('released-1')));await tap(t,find.byKey(const ValueKey('released-1')));
      api.advance(3);await settle(t);
      expect(find.text('Mini Live · Slide 7'),findsOneWidget);
      expect(find.byKey(const ValueKey('released-3')),findsNothing);
      expect(find.byKey(const ValueKey('released-2')),findsNothing);
      expect(find.textContaining('PRIVATE_NOTES'),findsNothing);
      await capture(t,'08-review-phone');
      final list=find.byKey(const ValueKey('participant-scroll'));
      await t.drag(list,const Offset(0,-240));await settle(t);
      expect(find.byKey(const ValueKey('pinned-mini')),findsOneWidget);
      await scrollTo(t,find.text('Ghi chú'),scrollable:find.descendant(of:list,matching:find.byType(Scrollable)).first);
      await tap(t,find.text('Ghi chú'));await settle(t);await t.pump(const Duration(milliseconds:250));await settle(t);
      final note=find.byKey(const ValueKey('note-input'));
      if(note.evaluate().isEmpty){await t.pump(const Duration(milliseconds:250));await settle(t);}
      await scrollTo(t,note,scrollable:find.descendant(of:list,matching:find.byType(Scrollable)).first);
      await t.enterText(note,'Ghi chú riêng');await settle(t);
      await scrollTo(t,find.text('Lưu ngay / Thử lại'),scrollable:find.descendant(of:list,matching:find.byType(Scrollable)).first);
      await tap(t,find.text('Lưu ngay / Thử lại'));await settle(t);
      expect(api.notes[slideIds[0]]?.body,'Ghi chú riêng');
      await capture(t,'09-notes-saved-phone');
      await scrollTo(t,note,scrollable:find.descendant(of:list,matching:find.byType(Scrollable)).first);
      await t.enterText(note,'Bản nháp giữ lại');api.offline=true;
      // Simulate the legal platform lifecycle path, not a direct paused to
      // resumed transition. The other writer commits while A is paused.
      FocusManager.instance.primaryFocus?.unfocus();
      for(final state in [AppLifecycleState.inactive,AppLifecycleState.hidden,AppLifecycleState.paused]){
        t.binding.handleAppLifecycleStateChanged(state);await settle(t);
      }
      api.notes[slideIds[0]]=const Note('Bản máy chủ khác',2);
      api.offline=false;
      for(final state in [AppLifecycleState.hidden,AppLifecycleState.inactive,AppLifecycleState.resumed]){
        t.binding.handleAppLifecycleStateChanged(state);await settle(t);
      }
      await t.pump(const Duration(milliseconds:250));await settle(t);
      if(find.byKey(const ValueKey('note-conflict-body')).evaluate().isEmpty){
        await t.pump(const Duration(milliseconds:250));await settle(t);
      }
      await scrollTo(t,find.byKey(const ValueKey('note-conflict-body')),scrollable:find.descendant(of:list,matching:find.byType(Scrollable)).first);
      expect(find.text('Bản máy chủ khác'),findsOneWidget);await capture(t,'10-note-conflict-phone');
      await scrollTo(t,find.text('Xác nhận lưu bản nháp'),scrollable:find.descendant(of:list,matching:find.byType(Scrollable)).first);
      await tap(t,find.text('Xác nhận lưu bản nháp'));await t.pump(const Duration(milliseconds:250));await settle(t);
      expect(api.notes[slideIds[0]]?.body,'Bản nháp giữ lại');
      // Simulated keyboard inset, not a physical keyboard test.
      t.view.viewInsets=const FakeViewPadding(bottom:300);await settle(t);
      expect(find.byKey(ValueKey('mini-${slideIds[3]}')),findsNothing);
      expect(find.byKey(const ValueKey('pinned-mini')),findsOneWidget);await capture(t,'11-keyboard-inset');
      t.view.resetViewInsets();await settle(t);
      await scrollTo(t,find.text('Tài liệu'),scrollable:find.descendant(of:list,matching:find.byType(Scrollable)).first);await tap(t,find.text('Tài liệu'));await settle(t);
      await scrollTo(t,find.text('Slide này chưa có tài liệu đính kèm.'),scrollable:find.descendant(of:list,matching:find.byType(Scrollable)).first);
      expect(find.text('Slide này chưa có tài liệu đính kèm.'),findsOneWidget);await capture(t,'12-material-empty');
      await tap(t,find.text('Go Live — Về bài trình chiếu'));await settle(t);
      expect(find.text('Follow Live'),findsOneWidget);expect(find.byKey(const ValueKey('pinned-mini')),findsNothing);
      api.finish();await settle(t);await settle(t);
      expect(find.text('Phiên trình chiếu đã kết thúc'),findsOneWidget);expect(find.byKey(const ValueKey('note-input')),findsNothing);
      await capture(t,'13-participant-ended');expect(t.takeException(),isNull);
    }finally{await stop(t,api);}
  });
  for(final width in [375.0,390.0,768.0,1024.0]){
    testWidgets('Native participant responsive width $width',(t)async{
      await setupPhone(t,width:width,height:width<500?812:1024);final api=FixtureApi();
      try{
        await join(t,api);await scrollTo(t,find.byKey(const ValueKey('released-1')));await tap(t,find.byKey(const ValueKey('released-1')));
        api.advance(3);await settle(t);expect(find.text('Mini Live · Slide 7'),findsOneWidget);expect(t.takeException(),isNull);
        await capture(t,'14-review-${width.toInt()}');
      }finally{await stop(t,api);}
    });
  }
}
