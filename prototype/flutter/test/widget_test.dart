import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:presentflow_prototype/main.dart';

void main() {
  testWidgets('Dashboard and student views open on phone', (tester) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(const PresentFlowApp());
    await tester.pumpAndSettle();
    expect(find.text('Không gian giảng dạy'), findsOneWidget);
    await tester.tap(find.descendant(of: find.byType(NavigationBar), matching: find.text('Live')));
    await tester.pumpAndSettle();
    expect(find.text('Bài giảng live'), findsOneWidget);
    expect(find.descendant(of: find.byKey(const ValueKey('stage-3')), matching: find.text('Giữ ghế phải nguyên tử')), findsOneWidget);
    await tester.tap(find.descendant(of: find.byType(NavigationBar), matching: find.text('Xem lại')));
    await tester.pumpAndSettle();
    expect(find.text('Bài giảng đang live'), findsOneWidget);
    expect(find.text('Review · Slide 4'), findsOneWidget);
    expect(find.byKey(const ValueKey('mini-3')), findsOneWidget);
    await tester.tap(find.byTooltip('Thu gọn Live'));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('mini-3')), findsNothing);
    await tester.tap(find.byTooltip('Mở Live thu nhỏ'));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('mini-3')), findsOneWidget);
    await tester.ensureVisible(find.text('‹ Slide trước'));
    await tester.tap(find.text('‹ Slide trước'));
    await tester.pumpAndSettle();
    expect(find.text('Review · Slide 3'), findsOneWidget);
    await tester.ensureVisible(find.text('Về bài giảng'));
    await tester.tap(find.text('Về bài giảng'));
    await tester.pumpAndSettle();
    expect(find.text('Bài giảng live'), findsOneWidget);
    await tester.tap(find.descendant(of: find.byType(NavigationBar), matching: find.text('Quiz')));
    await tester.pumpAndSettle();
    expect(find.text('Giảng viên chưa mở quiz.'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
