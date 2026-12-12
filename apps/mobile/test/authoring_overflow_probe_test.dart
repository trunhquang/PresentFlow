// Same operations as original failing test, split by viewport. Also runs
// unchanged against the immutable pre-fix checkout in PR25 CI.
import 'package:flutter/foundation.dart' as foundation;
import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:presentflow_mobile/presentation/authoring.dart';
import 'support/authoring_fixture.dart';

void main(){
  for(final size in [const Size(390,844),const Size(800,960),const Size(844,390)]){
    final label='${size.width.toInt()}x${size.height.toInt()}';
    testWidgets('authoring overflow probe $label text scale 2',(t)async{
      final api=AuthoringFixtureApi();final id=await api.authenticateTeacher('teacher.test.token');
      final previous=foundation.FlutterError.onError;
      var phase='mount';
      foundation.FlutterError.onError=(details){
        foundation.debugPrintSynchronously('PF_AUTHOR_LAYOUT_ERROR viewport=$label phase=$phase ${details.exceptionAsString()}');
        foundation.debugPrintSynchronously(details.toString());
        previous?.call(details);
      };
      void check(String next){
        expect(t.takeException(),isNull,reason:'viewport=$label phase=$phase');
        phase=next;
      }
      try{
        foundation.debugPrintSynchronously('PF_AUTHOR_LAYOUT_PROBE viewport=$label scale=2');
        await t.binding.setSurfaceSize(size);
        await t.pumpWidget(MaterialApp(home:MediaQuery(data:MediaQueryData(size:size,textScaler:TextScaler.linear(2)),
          child:DraftEditor(api:api,identity:id,initial:api.current))));
        await t.pump();
        check('edit');
        expect(find.byKey(ValueKey(size.width>=768?'author-wide':'author-compact')),findsOneWidget);
        if(size.width<768){await t.tap(find.byKey(const ValueKey('author-edit-tab')));await t.pump();}
        check('input');
        final field=find.byKey(const ValueKey('author-slide-body'));
        await t.ensureVisible(field);await t.enterText(field,'Updated at '+size.width.toString());await t.pump();
        expect(find.byKey(const ValueKey('author-save')).hitTestable(),findsOneWidget);
        check('save');
        await t.pump(const Duration(milliseconds:1000));await t.pumpAndSettle();
        expect(api.current.slides.single.body,'Updated at '+size.width.toString());
        check('acknowledged');
        foundation.debugPrintSynchronously('PF_AUTHOR_LAYOUT_PROBE_PASS viewport=$label');
      }finally{
        foundation.FlutterError.onError=previous;
        await t.pumpWidget(const SizedBox.shrink());await t.pump();
        await t.binding.setSurfaceSize(null);id.clear();api.close();
      }
    });
  }
}
