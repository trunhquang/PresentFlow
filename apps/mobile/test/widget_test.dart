import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:presentflow_mobile/main.dart';

void main() {
  testWidgets('Foundation shell renders on a narrow phone with no live data', (tester) async {
    tester.view.physicalSize = const Size(375, 812);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(const PresentFlowApp());
    await tester.pumpAndSettle();
    expect(find.text('PresentFlow'), findsOneWidget);
    expect(find.byKey(const ValueKey('session-unavailable')), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
