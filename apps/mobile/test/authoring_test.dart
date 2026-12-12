import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:presentflow_mobile/domain/authoring.dart';
import 'package:presentflow_mobile/domain/models.dart';
import 'package:presentflow_mobile/presentation/authoring.dart';
import 'support/authoring_fixture.dart';
import 'support/fixture_api.dart';

void main(){
  test('native authoring strict Unicode and paste bounds',(){
    expect(draftTitleValid('😀'*200),true);
    expect(draftTitleValid('😀'*201),false);
    expect(draftTitleValid(String.fromCharCode(0xd800)),false);
    expect(draftBodyValid('line\r\nline'),true);
    expect(draftBodyValid('x'*8001),false);
    final rows=parsePastedSlides('TicketBox\r\nGiữ ghế\r\n---\r\nTransaction\r\nKhóa');
    expect(rows.length,2);expect(rows.first.template,'title');expect(rows.last.body,'Khóa');
    expect(()=>parsePastedSlides('x'*40001),throwsFormatException);
    expect(()=>parsePastedSlides('x'*201),throwsFormatException);
  });
  test('acknowledgement attaches server ids without losing in-flight local edits',(){
    final base=fixtureDraft();
    final added=EditSlide.create(title:'New');
    final sent=DraftEdit.open(base).edit(slides:[...base.slides,added]);
    final current=sent.edit(slides:[added.edit(body:'Later'),base.slides.first]);
    final serverId=newCommandId();
    final remote=DraftView.parse({'revisionId':revisionId,'deckId':authorDeckId,'roomId':roomId,'revision':1,'draftVersion':2,'title':sent.title,'sourceRevisionId':null,'approvedAt':null,
      'slides':[{'ordinal':1,...base.slides.first.json},{'ordinal':2,...added.withId(serverId).json}]},roomId);
    final ack=current.acknowledge(sent,remote);
    expect(ack.dirty,true);expect(ack.base.meta.version,2);
    expect(ack.slides.first.id,serverId);expect(ack.slides.first.body,'Later');
    expect(ack.slides.last.id,authorSlideId);
    expect(()=>current.acknowledge(sent,fixtureDraft(version:2)),throwsFormatException);
    final rebased=ack.rebase(fixtureDraft(version:3));
    expect(rebased.slides.first.id,isNull);expect(rebased.slides.first.body,'Later');
    expect(()=>ack.rebase(fixtureDraft(version:3,approved:true)),throwsFormatException);
  });
  testWidgets('phone and tablet layout, text scale 2 and keyboard-safe save', (t)async{
    final api=AuthoringFixtureApi();final id=await api.authenticateTeacher('teacher.test.token');
    try{
      for(final size in [const Size(390,844),const Size(800,960),const Size(844,390)]){
        final width=size.width;
        await t.binding.setSurfaceSize(size);
        await t.pumpWidget(MaterialApp(home:MediaQuery(data:MediaQueryData(size:size,textScaler:TextScaler.linear(2)),child:DraftEditor(key:ValueKey(width),api:api,identity:id,initial:api.current))));
        await t.pump();
        expect(find.byKey(ValueKey(width>=768?'author-wide':'author-compact')),findsOneWidget);
        if(width<768){await t.tap(find.byKey(const ValueKey('author-edit-tab')));await t.pump();}
        final field=find.byKey(const ValueKey('author-slide-body'));
        await t.ensureVisible(field);await t.enterText(field,'Updated at '+width.toString());await t.pump();
        expect(find.byKey(const ValueKey('author-save')).hitTestable(),findsOneWidget);
        await t.pump(const Duration(milliseconds:1000));await t.pumpAndSettle();
        expect(api.current.slides.single.body,'Updated at '+width.toString());
        expect(t.takeException(),isNull);
        await t.pumpWidget(const SizedBox.shrink());await t.pump();
      }
    }finally{await t.pumpWidget(const SizedBox.shrink());await t.binding.setSurfaceSize(null);id.clear();api.close();}
  });
  testWidgets('lost committed response pauses; authoritative adoption does not duplicate write',(t)async{
    final api=AuthoringFixtureApi();final id=await api.authenticateTeacher('teacher.test.token');
    try{
      await t.binding.setSurfaceSize(const Size(390,844));
      await t.pumpWidget(MaterialApp(home:DraftEditor(api:api,identity:id,initial:api.current)));
      await t.tap(find.byKey(const ValueKey('author-edit-tab')));await t.pump();
      final field=find.byKey(const ValueKey('author-slide-body'));
      api.failAfterCommit=true;await t.ensureVisible(field);await t.enterText(field,'Local after lost ack');
      await t.pump(const Duration(milliseconds:1000));await t.pumpAndSettle();
      expect(api.saves,1);expect(api.current.meta.version,2);
      expect(t.widget<TextField>(field).controller!.text,'Local after lost ack');
      final check=find.byKey(const ValueKey('author-check'));await t.ensureVisible(check);await t.tap(check);await t.pumpAndSettle();
      expect(find.text('So sánh phiên bản'),findsOneWidget);
      final use=find.byKey(const ValueKey('author-use-remote'));await t.ensureVisible(use);await t.tap(use);await t.pumpAndSettle();
      await t.tap(find.widgetWithText(FilledButton,'Dùng bản máy chủ'));await t.pumpAndSettle();
      expect(api.saves,1);expect(find.textContaining('v2 · Đã lưu'),findsOneWidget);
      expect(t.takeException(),isNull);
    }finally{await t.pumpWidget(const SizedBox.shrink());await t.binding.setSurfaceSize(null);id.clear();api.close();}
  });
}
