import 'dart:typed_data';

import 'package:flutter/services.dart' show PlatformException;
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:presentflow_mobile/domain/authoring.dart';
import 'package:presentflow_mobile/domain/models.dart';
import 'package:presentflow_mobile/domain/pptx_import.dart';
import 'package:presentflow_mobile/infrastructure/pptx_picker.dart';
import 'package:presentflow_mobile/presentation/authoring.dart';
import 'package:presentflow_mobile/presentation/pptx_review.dart';

import 'support/authoring_fixture.dart';
import 'support/fixture_api.dart';

class _ReviewApi extends AuthoringFixtureApi {
  ImportCandidate? candidate;

  @override
  Future<DraftPage> draftPage(
    Identity i,
    String room, {
    String? cursor,
  }) async => DraftPage.parse({'revisions': [], 'nextCursor': null}, room);

  @override
  Future<ImportCandidate?> getImport(Identity i, DraftView d) async =>
      candidate;

  @override
  Future<void> cancelImport(Identity i, DraftView d, ImportCandidate c) async {
    if (c.id != candidate?.id) throw StateError('Unexpected import');
    candidate = null;
  }
}

ImportCandidate _candidate() => ImportCandidate(
  newCommandId(),
  revisionId,
  1,
  DateTime.now().add(const Duration(hours: 1)),
  const ['TEXT_ONLY', 'LAYOUT_NOT_PRESERVED', 'FONTS_NOT_PRESERVED'],
  [ImportedSlide(EditSlide.create(title: 'Product Workshop'), const [])],
);

Finder _key(String name) => find.byKey(ValueKey('pptx-$name'));

Future<void> _tap(WidgetTester t, Finder finder) async {
  await t.ensureVisible(finder);
  await t.pumpAndSettle();
  await t.tap(finder);
  await t.pumpAndSettle();
}

void main() {
  testWidgets('catalog describes PPTX availability for this build', (t) async {
    final api = _ReviewApi();
    final id = await api.authenticateTeacher('teacher.test.token');
    addTearDown(() {
      id.clear();
      api.close();
    });
    await t.pumpWidget(
      MaterialApp(
        home: AuthoringCatalog(
          api: api,
          identity: id,
          room: Room.parse({'roomId': roomId, 'name': 'Workshop'}),
        ),
      ),
    );
    await t.pumpAndSettle();
    expect(
      find.textContaining('để nhập PPTX'),
      pptxEnabled ? findsOneWidget : findsNothing,
    );
    expect(
      find.textContaining('AI và PPTX chưa khả dụng'),
      pptxEnabled ? findsNothing : findsOneWidget,
    );
    await t.pumpWidget(const SizedBox.shrink());
  });

  for (final size in [const Size(390, 844), const Size(1024, 768)]) {
    testWidgets(
      'PPTX selection and confirmation stay local to one review at $size',
      (t) async {
        final api = _ReviewApi();
        final id = await api.authenticateTeacher('teacher.test.token');
        final messenger = t.binding.defaultBinaryMessenger;
        final calls = <String>[];
        var pickerFails = false;
        messenger.setMockMethodCallHandler(pptxPickerChannel, (call) async {
          calls.add(call.method);
          if (pickerFails) throw PlatformException(code: 'INVALID_INPUT');
          return Uint8List.fromList([80, 75, 3, 4]);
        });
        await t.binding.setSurfaceSize(size);
        try {
          await t.pumpWidget(
            MaterialApp(
              home: PptxReview(api: api, identity: id, initial: api.current),
            ),
          );
          await t.pumpAndSettle();
          bool enabled(String name) =>
              t.widget<FilledButton>(_key(name)).onPressed != null;
          expect(enabled('upload'), isFalse);
          await _tap(t, _key('pick'));
          expect(calls, ['pickPptx']);
          expect(find.text('Đã chọn tệp · 4 bytes'), findsOneWidget);
          expect(enabled('upload'), isTrue);

          pickerFails = true;
          await _tap(t, _key('pick'));
          expect(find.textContaining('Chọn tệp .pptx hợp lệ'), findsOneWidget);
          expect(find.textContaining('Đã chọn tệp'), findsNothing);
          await _tap(t, _key('refresh'));
          expect(enabled('upload'), isFalse);

          pickerFails = false;
          await _tap(t, _key('pick'));
          expect(enabled('upload'), isTrue);
          // Another client staged a different candidate before local upload.
          api.candidate = _candidate();
          await _tap(t, _key('refresh'));
          await _tap(t, _key('replace'));
          await _tap(t, _key('confirm'));
          expect(enabled('apply'), isTrue);
          await _tap(t, _key('cancel'));
          await _tap(t, find.text('Xác nhận hủy import'));
          expect(api.candidate, isNull);
          expect(enabled('upload'), isFalse);
          expect(find.textContaining('Đã chọn tệp'), findsNothing);

          api.candidate = _candidate();
          await _tap(t, _key('refresh'));
          expect(find.text('✓ Thêm vào cuối draft'), findsOneWidget);
          expect(t.widget<CheckboxListTile>(_key('confirm')).value, isFalse);
          expect(enabled('apply'), isFalse);
        } finally {
          messenger.setMockMethodCallHandler(pptxPickerChannel, null);
          await t.pumpWidget(const SizedBox.shrink());
          await t.binding.setSurfaceSize(null);
          id.clear();
          api.close();
        }
      },
    );
  }
}
