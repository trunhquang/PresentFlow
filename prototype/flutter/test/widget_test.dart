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
    await tester.tap(find.text('Live').last);
    await tester.pumpAndSettle();
    expect(find.text('Bài giảng live'), findsOneWidget);
    expect(find.text('Giữ ghế phải nguyên tử'), findsOneWidget);
    await tester.tap(find.text('Xem lại').last);
    await tester.pumpAndSettle();
    expect(find.text('Bài giảng đang live'), findsOneWidget);
    expect(find.text('Review · Slide 4'), findsOneWidget);
    await tester.ensureVisible(find.text('‹ Slide trước'));
    await tester.tap(find.text('‹ Slide trước'));
    await tester.pumpAndSettle();
    expect(find.text('Review · Slide 3'), findsOneWidget);
    await tester.ensureVisible(find.text('Về bài giảng'));
    await tester.tap(find.text('Về bài giảng'));
    await tester.pumpAndSettle();
    expect(find.text('Bài giảng live'), findsOneWidget);
    await tester.tap(find.text('Quiz').last);
    await tester.pumpAndSettle();
    expect(find.text('Giảng viên chưa mở quiz.'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
