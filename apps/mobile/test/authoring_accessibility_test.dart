// Actual widget-rendered PNGs at 2x with simulated keyboard insets.
// Actual Android IME and real backend gates remain separate and unchanged.
import 'dart:io';
import 'dart:ui' as ui;
import 'package:flutter/foundation.dart' as foundation;
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:presentflow_mobile/presentation/authoring.dart';
import 'support/authoring_fixture.dart';

const _root=ValueKey('author-scale-root');
final _dir=Platform.environment['PF_AUTHOR_SCALE_EVIDENCE'];
String? _font;
Future<void> _capture(WidgetTester t,String filename)async{
  if(_dir==null)return;
  await t.pump();
  final boundary=t.renderObject<RenderRepaintBoundary>(find.byKey(_root));
  await t.runAsync(()async{
    final image=await boundary.toImage(pixelRatio:1);
    try{
      final bytes=await image.toByteData(format:ui.ImageByteFormat.png);
      if(bytes==null)throw StateError('No PNG bytes');
      final dir=Directory(_dir!);await dir.create(recursive:true);
      await File('${dir.path}/$filename.png').writeAsBytes(bytes.buffer.asUint8List(bytes.offsetInBytes,bytes.lengthInBytes));
    }finally{image.dispose();}
  });
}
void main(){
  setUpAll(()async{
    final font=Platform.environment['PF_WIDGET_FONT'];
    if(font!=null&&File(font).existsSync()){
      final loader=FontLoader('AuthorScaleSans')..addFont(File(font).readAsBytes().then(ByteData.sublistView));
      await loader.load();_font='AuthorScaleSans';
    }
    if(_dir!=null&&_font==null)throw StateError('CI screenshot font is required');
  });
  final profiles=<({String id,Size size,double inset})>[
    (id:'phone-375',size:const Size(375,812),inset:300),
    (id:'phone-390',size:const Size(390,844),inset:320),
    (id:'tablet-800',size:const Size(800,960),inset:360),
    (id:'tablet-960-landscape',size:const Size(960,800),inset:300),
    (id:'phone-844-landscape',size:const Size(844,390),inset:140),
    (id:'tablet-1024-landscape',size:const Size(1024,768),inset:280),
  ];
  for(final p in profiles){
    testWidgets('FIX-42 ${p.id} text scale 200 percent, dropdown and IME inset',(t)async{
      final api=AuthoringFixtureApi();final identity=await api.authenticateTeacher('teacher.test.token');
      final previous=foundation.FlutterError.onError;
      var phase='mount';
      foundation.FlutterError.onError=(details){
        foundation.debugPrintSynchronously('PF_AUTHOR_LAYOUT_ERROR viewport=${p.id} phase=$phase ${details.exceptionAsString()}');
        foundation.debugPrintSynchronously(details.toString());
        previous?.call(details);
      };
      void check(String next){
        expect(t.takeException(),isNull,reason:'${p.id}: $phase');
        phase=next;
      }
      final field=find.byKey(const ValueKey('author-slide-body'));
      final save=find.byKey(const ValueKey('author-save'));
      final status=find.byKey(const ValueKey('author-status'));
      try{
        t.view.devicePixelRatio=1;t.view.physicalSize=p.size;
        await t.pumpWidget(RepaintBoundary(key:_root,child:MaterialApp(
          debugShowCheckedModeBanner:false,
          theme:ThemeData(useMaterial3:true,fontFamily:_font,
            colorScheme:ColorScheme.fromSeed(seedColor:const Color(0xFF2457D6)),
            filledButtonTheme:FilledButtonThemeData(style:FilledButton.styleFrom(minimumSize:const Size(44,48))),
            outlinedButtonTheme:OutlinedButtonThemeData(style:OutlinedButton.styleFrom(minimumSize:const Size(44,48))),
            textButtonTheme:TextButtonThemeData(style:TextButton.styleFrom(minimumSize:const Size(44,48))),
            inputDecorationTheme:InputDecorationTheme(border:OutlineInputBorder(borderRadius:BorderRadius.circular(8)))),
          builder:(context,child)=>MediaQuery(data:MediaQuery.of(context).copyWith(textScaler:TextScaler.linear(2)),child:child!),
          home:DraftEditor(api:api,identity:identity,initial:api.current))));
        await t.pumpAndSettle();
        check('edit-mode');
        expect(find.byKey(ValueKey(p.size.width>=768?'author-wide':'author-compact')),findsOneWidget);
        if(p.size.width<768){await t.tap(find.byKey(const ValueKey('author-edit-tab')));await t.pumpAndSettle();}
        expect(MediaQuery.textScalerOf(t.element(field)).scale(16),32);
        check('dropdown');
        final dropdown=find.byType(DropdownButtonFormField<String>);
        await t.ensureVisible(dropdown);await t.tap(dropdown);await t.pumpAndSettle();
        final quiz=find.text('Quiz placeholder').last;
        await t.ensureVisible(quiz);await t.tap(quiz);await t.pumpAndSettle();
        check('manual-save');
        await t.ensureVisible(field);await t.enterText(field,'Nội dung kiểm thử 200%');
        await t.pump();
        expect(save.hitTestable(),findsOneWidget);
        expect(t.widget<FilledButton>(save).onPressed,isNotNull);
        await t.tap(save);await t.pumpAndSettle();
        expect(api.current.slides.single.template,'quiz');
        expect(api.current.slides.single.body,'Nội dung kiểm thử 200%');
        expect(t.widget<Text>(status).data,contains('Đã lưu'));
        FocusManager.instance.primaryFocus?.unfocus();await t.pumpAndSettle();
        await t.ensureVisible(field);await t.pump();
        check('closed-200');
        await _capture(t,'${p.id}-closed');
        check('ime-inset');
        await t.showKeyboard(field);
        t.view.viewInsets=FakeViewPadding(bottom:p.inset);
        await t.pumpAndSettle();
        await t.ensureVisible(field);await t.pump();
        final editable=find.descendant(of:field,matching:find.byType(EditableText));
        expect(t.widget<EditableText>(editable).focusNode.hasFocus,true);
        expect(MediaQuery.textScalerOf(t.element(field)).scale(16),32);
        expect(t.view.viewInsets.bottom,p.inset);
        await t.enterText(field,'Giữ nội dung khi mở bàn phím');await t.pump();
        expect(save.hitTestable(),findsOneWidget,reason:'save must remain visible above simulated inset');
        expect(t.widget<FilledButton>(save).onPressed,isNotNull);
        expect(t.getRect(save).bottom,lessThanOrEqualTo(p.size.height-p.inset+1));
        check('ime-dirty');
        await _capture(t,'${p.id}-ime-inset');
        check('ime-save');
        await t.tap(save);await t.pumpAndSettle();
        expect(api.current.slides.single.body,'Giữ nội dung khi mở bàn phím');
        expect(t.widget<Text>(status).data,contains('Đã lưu'));
        t.view.resetViewInsets();
        FocusManager.instance.primaryFocus?.unfocus();await t.pumpAndSettle();
        check('reopen');
        await t.ensureVisible(field);await t.showKeyboard(field);
        t.view.viewInsets=FakeViewPadding(bottom:p.inset);
        await t.pumpAndSettle();
        expect(t.widget<EditableText>(editable).focusNode.hasFocus,true);
        expect(save.hitTestable(),findsOneWidget);
        expect(t.widget<TextField>(field).controller!.text,'Giữ nội dung khi mở bàn phím');
        check('complete');
        foundation.debugPrintSynchronously('PF_AUTHOR_SCALE_CASE_PASS ${p.id} ${p.size.width.toInt()}x${p.size.height.toInt()} scale=2 inset=${p.inset.toInt()}');
      }catch(_){
        if(find.byKey(_root).evaluate().length==1){
          try{await _capture(t,'diagnostic-${p.id}-$phase');}catch(e){foundation.debugPrintSynchronously('PF_AUTHOR_CAPTURE_FAILED ${p.id} $e');}
        }
        rethrow;
      }finally{
        foundation.FlutterError.onError=previous;
        t.view.resetViewInsets();
        await t.pumpWidget(const SizedBox.shrink());await t.pump();
        t.view.resetPhysicalSize();t.view.resetDevicePixelRatio();
        identity.clear();api.close();
      }
    });
  }
}
