// Test-only keyboard transport. Never assign to a production controller.
import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';

EditableText editable(WidgetTester t, Finder field) =>
    t.widget<EditableText>(find.descendant(of: field, matching: find.byType(EditableText)));

Future<void> inputWait(WidgetTester t, bool Function() ready, String label,
    {int seconds = 12}) async {
  final deadline = DateTime.now().add(Duration(seconds: seconds));
  do {
    await t.pump(const Duration(milliseconds: 100));
    if (ready()) return;
  } while (DateTime.now().isBefore(deadline));
  fail('PF_INPUT timeout: $label');
}

Future<void> clearInputFocus(WidgetTester t) async {
  FocusManager.instance.primaryFocus?.unfocus();
  // showKeyboard only requests a keyboard when focusedEditable changes.
  // Clear the binding's cached client, including when reusing the same field.
  t.binding.focusedEditable = null;
  await t.pump(const Duration(milliseconds: 200));
}

Future<void> controlledEnter(WidgetTester t, Finder field, String value,
    String label) async {
  expect(t.testTextInput.isRegistered, true,
      reason: 'Synthetic input requires an exclusive TestTextInput transport');
  await clearInputFocus(t);
  await inputWait(t, () => field.evaluate().length == 1 &&
      t.widget<TextField>(field).enabled != false, 'enabled $label');
  await t.ensureVisible(field);
  await t.pump();
  await t.showKeyboard(field);
  await inputWait(t, () => editable(t, field).focusNode.hasFocus, 'focus $label');
  t.testTextInput.enterText(value);
  // Verify after several frames; never include the actual value in logs.
  for (var n = 0; n < 3; n++) {
    await t.pump(const Duration(milliseconds: 150));
    final current = editable(t, field).controller.value;
    expect(current.text == value, true, reason: 'committed $label frame $n');
    expect(current.selection.isCollapsed &&
        current.selection.baseOffset == value.length, true,
        reason: 'caret $label frame $n');
  }
  print('PF_CONTROLLED_INPUT: $label committed');
}
