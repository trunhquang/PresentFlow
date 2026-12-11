import 'dart:convert';
import 'dart:typed_data';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:presentflow_mobile/main.dart';
import 'package:presentflow_mobile/domain/models.dart';
import 'package:presentflow_mobile/infrastructure/api.dart';
import 'package:presentflow_mobile/presentation/common.dart';
import 'support/fixture_api.dart';

const assets = [
  '30000000-0000-0000-0000-000000000001',
  '30000000-0000-0000-0000-000000000002',
  '30000000-0000-0000-0000-000000000003',
];

class _TextAsset implements AssetBytes {
  @override final Uint8List bytes;
  @override final String mediaType = 'text/plain';
  @override final String extension = 'txt';
  @override final bool attachment = true;
  _TextAsset(String value): bytes = Uint8List.fromList(utf8.encode(value));
}

// Test adapter only. The real Android E2E still reads authorized server bytes.
class _ResourceFixture extends FixtureApi {
  final reads = <String>[];
  Json current(int n) => {...slideJson(n), 'authorizedAssetIds': n == 0 ? assets : <String>[]};
  @override
  Future<Presenter> presenter(Identity i, String id) async {
    await super.presenter(i,id);
    return Presenter.parse({
      'sessionId': id, 'sequence': seq, 'currentSlide': current(index),
      'speakerNotes': 'PRIVATE_NOTES_${ordinals[index]}',
      'nextSlide': index < 3 ? current(index+1) : null,
      'outline': [for (var n=0;n<4;n++)
        {'slideId':slideIds[n],'ordinal':ordinals[n],'title':'Slide ${ordinals[n]} — TicketBox'}],
    },id);
  }
  @override
  Future<AssetBytes> asset(Identity i, String session, String id) async {
    check();
    if (i.kind != IdentityKind.teacher || session != sessionId ||
        index != 0 || !assets.contains(id)) throw const ApiFailure(404,'NOT_FOUND');
    reads.add(id);
    return _TextAsset('Fixture resource ${assets.indexOf(id)+1}');
  }
}

Finder tile(String id) => find.byKey(ValueKey('host-material-$id'));
Finder header(String id) => find.descendant(of:tile(id),matching:find.byType(ListTile));
Finder resource(String id) => find.descendant(of:tile(id),matching:find.byKey(ValueKey(id)));
Future<void> reveal(WidgetTester t,Finder f) async {
  expect(f,findsOneWidget);
  await t.ensureVisible(f);
  await t.pumpAndSettle();
}
Future<void> press(WidgetTester t,Finder f) async {
  await reveal(t,f);
  await t.tap(f);
  await t.pumpAndSettle();
  expect(t.takeException(),isNull);
}
void main() {
  for (final size in [const Size(390,844),const Size(800,1024)]) {
    testWidgets('FIX-08/09/10 presenter multi-resource Material and interaction at ${size.width}',(t) async {
      t.view.physicalSize=size;
      t.view.devicePixelRatio=1;
      addTearDown(t.view.resetPhysicalSize);
      addTearDown(t.view.resetDevicePixelRatio);
      final api=_ResourceFixture();
      try {
        await t.pumpWidget(PresentFlowApp(api:api,links:api.factory));
        await t.pumpAndSettle();
        await t.enterText(find.byKey(const ValueKey('access-token')),'teacher.test.token');
        await press(t,find.widgetWithText(FilledButton,'Kết nối người trình bày'));
        await press(t,find.byKey(ValueKey('revision-$revisionId')));
        await press(t,find.widgetWithText(FilledButton,'Bắt đầu trình chiếu'));
        expect(find.text('Đang trình chiếu'),findsOneWidget);
        expect(find.byType(ExpansionTile),findsNWidgets(2));
        final a=assets[1],b=assets[2];
        expect(resource(a),findsNothing);
        expect(resource(b),findsNothing);
        expect(api.reads.where((id)=>id==a||id==b),isEmpty);
        // Assert an actual painted Material surface is between the tile and
        // the containing Panel, not just the Scaffold's distant Material.
        final panel=find.ancestor(of:tile(a),matching:find.byType(Panel));
        expect(panel,findsOneWidget);
        final surface=find.ancestor(of:header(a),matching:find.byWidgetPredicate(
          (w)=>w is Material && w.color==Colors.white && w.shape is RoundedRectangleBorder));
        expect(surface.evaluate().isNotEmpty,true,reason:'interactive Material surface');
        await reveal(t,header(a));
        // Exercise pointer-down and the ink/pressed state before releasing.
        final gesture=await t.startGesture(t.getCenter(header(a)));
        await t.pump(const Duration(milliseconds:100));
        expect(t.takeException(),isNull);
        await gesture.up();
        await t.pumpAndSettle();
        expect(find.text('Fixture resource 2'),findsOneWidget);
        expect(api.reads.where((id)=>id==a).length,1);
        expect(t.takeException(),isNull);
        await press(t,header(b));
        expect(find.text('Fixture resource 2'),findsOneWidget);
        expect(find.text('Fixture resource 3'),findsOneWidget);
        expect(api.reads.where((id)=>id==b).length,1);
        await press(t,header(a));
        expect(resource(a),findsNothing);
        expect(find.text('Fixture resource 2'),findsNothing);
        expect(find.text('Fixture resource 3'),findsOneWidget);
        await press(t,header(a));
        expect(find.text('Fixture resource 2'),findsOneWidget);
        expect(api.reads.where((id)=>id==a).length,2);
        await press(t,header(b));
        expect(resource(b),findsNothing);
        await press(t,header(a));
        expect(resource(a),findsNothing);
        expect(t.takeException(),isNull);
      } finally {
        await t.pumpWidget(const SizedBox.shrink());
        await t.pumpAndSettle();
        api.close();
      }
    });
  }
}
