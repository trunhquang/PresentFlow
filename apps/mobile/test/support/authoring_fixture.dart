// Isolated deterministic draft fixture for widget/IME diagnostics only.
import 'package:presentflow_mobile/domain/models.dart';
import 'package:presentflow_mobile/domain/authoring.dart';
import 'package:presentflow_mobile/infrastructure/api.dart';
import 'fixture_api.dart';

const authorSlideId='30000000-0000-0000-0000-000000000001';
const authorDeckId='30000000-0000-0000-0000-000000000002';
DraftView fixtureDraft({int version=1,String title='Native draft',String body='',bool approved=false})=>DraftView.parse({
  'revisionId':revisionId,'deckId':authorDeckId,'roomId':roomId,'revision':1,'draftVersion':version,'title':'TicketBox editor','sourceRevisionId':null,
  'approvedAt':approved?'2026-01-01T00:00:00.000Z':null,
  'slides':[{'slideId':authorSlideId,'ordinal':1,'title':title,'body':body,'speakerNotes':'','template':'content'}]
},roomId);
class AuthoringFixtureApi extends FixtureApi{
  DraftView current=fixtureDraft();
  int saves=0;
  bool failAfterCommit=false;
  @override Future<DraftView> draft(Identity i,String room,String id)async{
    check();if(room!=roomId||id!=revisionId)throw const ApiFailure(404,'NOT_FOUND');
    return current;
  }
  @override Future<DraftView> saveDraft(Identity i,DraftEdit edit)async{
    check();
    if(edit.base.meta.version!=current.meta.version)throw const ApiFailure(409,'STALE_DRAFT');
    final rows=[for(var j=0;j<edit.slides.length;j++){'ordinal':j+1,...edit.slides[j].withId(edit.slides[j].id??newCommandId()).json}];
    current=DraftView.parse({'revisionId':revisionId,'deckId':authorDeckId,'roomId':roomId,'revision':1,'draftVersion':current.meta.version+1,'title':edit.title,'sourceRevisionId':null,'approvedAt':null,'slides':rows},roomId);
    saves++;
    if(failAfterCommit){failAfterCommit=false;throw const ApiFailure(503,'CONNECTION_LOST');}
    return current;
  }
}
