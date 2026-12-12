// Isolated Android input regression. Uses the actual PresentFlow entry UI
// and synthetic FixtureApi only; never represents real backend acceptance.
import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:presentflow_mobile/main.dart';
import 'package:presentflow_mobile/domain/models.dart';
import '../test/support/fixture_api.dart';
import '../test/support/authoring_fixture.dart';
import 'package:presentflow_mobile/presentation/authoring.dart';
import 'support/controlled_input.dart';

final field = find.byKey(const ValueKey('access-token'));
final button = find.widgetWithText(FilledButton, 'Kết nối người trình bày');
final denied = find.text('Bạn không có quyền thực hiện thao tác này.');
final workspace = find.text('Tải lại danh sách');
const wrong = 'wrong';
const right = 'teacher.test.token'; // Fixture only; not an actual OIDC token.

class DelayedFixtureApi extends FixtureApi {
  int attempts = 0;
  @override
  Future<Identity> authenticateTeacher(String token) async {
    attempts++;
    await Future<void>.delayed(const Duration(milliseconds: 300));
    return super.authenticateTeacher(token);
  }
}

Future<void> boot(WidgetTester t, FixtureApi api) async {
  await t.pumpWidget(PresentFlowApp(api: api, links: api.factory));
  await inputWait(t, () => field.evaluate().length == 1, 'entry');
}
Future<void> stop(WidgetTester t, FixtureApi api) async {
  await clearInputFocus(t);
  await t.pumpWidget(const SizedBox.shrink());
  await t.pump(const Duration(milliseconds: 300));
  api.close();
}
Future<void> submit(WidgetTester t) async {
  await clearInputFocus(t);
  await t.ensureVisible(button);
  await t.pump();
  await t.tap(button);
  await t.pump();
}
Future<void> assertDenied(WidgetTester t) async {
  await inputWait(t, () => denied.evaluate().isNotEmpty &&
      field.evaluate().length == 1 &&
      t.widget<TextField>(field).enabled != false, 'denied and re-enabled');
  expect(editable(t, field).controller.text == wrong, true,
      reason: 'denial preserves first input');
  expect(editable(t, field).focusNode.hasFocus, false,
      reason: 'focus released for submission');
}
Future<void> assertWorkspace(WidgetTester t, DelayedFixtureApi api) async {
  await inputWait(t, () => workspace.evaluate().isNotEmpty, 'workspace');
  expect(api.attempts, 2);
  expect(field, findsNothing);
}

void main() {
  final binding = IntegrationTestWidgetsFlutterBinding.ensureInitialized();
  testWidgets('FIX-01/03 legacy unregistered input probe (observational)', (t) async {
    final api = DelayedFixtureApi();
    expect(binding.testTextInput.isRegistered, false);
    try {
      await boot(t, api);
      // Deliberately replicate old transport; this is a probe, not the fix.
      await t.enterText(field, wrong);
      await t.pump(const Duration(milliseconds: 400));
      final first = editable(t, field).controller.text == wrong;
      print('PF_INPUT_LEGACY: first=$first mock=false');
      if (!first) return;
      FocusManager.instance.primaryFocus?.unfocus();
      await t.pump(const Duration(milliseconds: 300));
      await t.ensureVisible(button);
      await t.tap(button);
      await inputWait(t, () => denied.evaluate().isNotEmpty &&
          t.widget<TextField>(field).enabled != false, 'legacy denial');
      FocusManager.instance.primaryFocus?.unfocus();
      await t.pump(const Duration(milliseconds: 300));
      await t.enterText(field, right);
      await t.pump(const Duration(milliseconds: 400));
      final e = editable(t, field);
      print('PF_INPUT_LEGACY: second=${e.controller.text == right} focus=${e.focusNode.hasFocus} ime=${t.view.viewInsets.bottom > 0}');
    } finally {
      await stop(t, api);
      await inputWait(t, () => t.view.viewInsets.bottom == 0, 'legacy IME closed');
    }
  }, timeout: const Timeout(Duration(minutes: 1)));

  testWidgets('FIX-01/02/04 exclusive synthetic input after denied submit', (t) async {
    final api = DelayedFixtureApi();
    binding.testTextInput.register();
    try {
      await boot(t, api);
      final controller = editable(t, field).controller;
      await controlledEnter(t, field, wrong, 'first');
      await clearInputFocus(t);
      expect(editable(t, field).focusNode.hasFocus, false);
      await controlledEnter(t, field, wrong, 'refocus');
      expect(identical(editable(t, field).controller, controller), true);
      await submit(t);
      expect(t.widget<TextField>(field).enabled, false, reason: 'busy disables input');
      await assertDenied(t);
      expect(identical(editable(t, field).controller, controller), true);
      await controlledEnter(t, field, right, 'retry');
      expect(t.view.viewInsets.bottom == 0, true, reason: 'no competing real IME');
      await submit(t);
      await assertWorkspace(t, api);
      print('PF_INPUT_SYNTHETIC_PASS');
    } finally {
      await stop(t, api);
      binding.testTextInput.unregister();
    }
  }, timeout: const Timeout(Duration(minutes: 1)));

  testWidgets('FIX-05 real Android IME visible, native OS key events, retry', (t) async {
    final api = DelayedFixtureApi();
    expect(binding.testTextInput.isRegistered, false);
    try {
      await boot(t, api);
      // No TestTextInput.enterText or controller write in this test.
      await t.ensureVisible(field);
      await t.tap(field);
      await inputWait(t, () => editable(t, field).focusNode.hasFocus &&
          t.view.viewInsets.bottom > 0, 'native IME opened first');
      print('PF_INPUT_NATIVE_READY_1');
      await inputWait(t, () => editable(t, field).controller.text == wrong,
          'first native OS input', seconds: 40);
      await submit(t);
      await assertDenied(t);
      await inputWait(t, () => t.view.viewInsets.bottom == 0, 'native IME dismissed');
      await t.ensureVisible(field);
      await t.tap(field);
      await inputWait(t, () => editable(t, field).focusNode.hasFocus &&
          t.view.viewInsets.bottom > 0, 'native IME reopened');
      print('PF_INPUT_NATIVE_READY_2');
      await inputWait(t, () => editable(t, field).controller.text == right,
          'second native OS input', seconds: 40);
      await submit(t);
      await assertWorkspace(t, api);
      print('PF_INPUT_NATIVE_PASS');
    } finally {
      await stop(t, api);
    }
  }, timeout: const Timeout(Duration(minutes: 2)));

  testWidgets('F002-05 actual editor native IME focus and reopen with OS input', (t) async {
    final api=AuthoringFixtureApi();
    final identity=await api.authenticateTeacher(right);
    expect(binding.testTextInput.isRegistered,false);
    final title=find.byKey(const ValueKey('author-slide-title'));
    final body=find.byKey(const ValueKey('author-slide-body'));
    final save=find.byKey(const ValueKey('author-save'));
    try{
      await t.pumpWidget(MaterialApp(home:DraftEditor(api:api,identity:identity,initial:api.current)));
      await t.pump();
      final tab=find.byKey(const ValueKey('author-edit-tab'));
      if(tab.evaluate().isNotEmpty){await t.tap(tab);await t.pump();}
      await inputWait(t,()=>title.evaluate().length==1,'editor title');
      await t.ensureVisible(title);await t.tap(title);
      await inputWait(t,()=>editable(t,title).focusNode.hasFocus&&t.view.viewInsets.bottom>0,'editor native IME opened title');
      // No synthetic enterText or controller write. Host sends Android OS input.
      print('PF_AUTHOR_IME_READY_1');
      await inputWait(t,()=>editable(t,title).controller.text=='NativeTitle','editor title OS input',seconds:40);
      await inputWait(t,()=>save.hitTestable().evaluate().isNotEmpty,'save visible above IME');
      await clearInputFocus(t);
      await inputWait(t,()=>t.view.viewInsets.bottom==0,'editor IME closed');
      await t.ensureVisible(body);await t.tap(body);
      await inputWait(t,()=>editable(t,body).focusNode.hasFocus&&t.view.viewInsets.bottom>0,'editor native IME reopened body');
      print('PF_AUTHOR_IME_READY_2');
      await inputWait(t,()=>editable(t,body).controller.text=='NativeBody','editor body OS input',seconds:40);
      await inputWait(t,()=>save.hitTestable().evaluate().isNotEmpty,'save visible above reopened IME');
      await clearInputFocus(t);
      await inputWait(t,()=>api.current.slides.single.title=='NativeTitle'&&api.current.slides.single.body=='NativeBody','editor saves both fields',seconds:20);
      expect(t.takeException(),isNull);
      print('PF_AUTHOR_IME_NATIVE_PASS');
    }finally{
      identity.clear();
      await stop(t,api);
    }
  },timeout:const Timeout(Duration(minutes:2)));
}
