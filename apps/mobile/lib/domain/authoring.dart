import 'dart:convert';
import 'models.dart';

const draftTemplates=['title','content','quiz'];
const maxDraftSlides=60,maxDraftTitle=200,maxDraftBody=8000,maxPaste=40000;
String normalizeDraftText(String s)=>s.replaceAll(RegExp(r'\r\n?'),'\n');
bool _unicode(String s){
  final c=s.codeUnits;
  for(var i=0;i<c.length;i++){
    final n=c[i];
    if(n>=0xd800&&n<=0xdbff){if(i+1==c.length||c[i+1]<0xdc00||c[i+1]>0xdfff)return false;i++;}
    else if(n>=0xdc00&&n<=0xdfff)return false;
  }
  return true;
}
bool draftTitleValid(String s)=>s.trim().isNotEmpty&&s.runes.length<=maxDraftTitle&&_unicode(s)&&!RegExp(r'[\x00-\x1f\x7f]').hasMatch(s);
bool draftBodyValid(String s)=>s.runes.length<=maxDraftBody&&_unicode(s)&&!RegExp(r'[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]').hasMatch(s);
int _version(Object? n){final v=positive(n);if(v>2147483647)invalid();return v;}
class EditSlide {
  final String key,title,body,notes,template;
  final String? id;
  const EditSlide({required this.key,required this.id,required this.title,required this.body,required this.notes,required this.template});
  factory EditSlide.create({String title='Slide mới',String body='',String template='content'})=>EditSlide(key:newCommandId(),id:null,title:title,body:body,notes:'',template:template);
  factory EditSlide.parse(Object? raw,int ordinal){
    final j=object(raw,['slideId','ordinal','title','body','speakerNotes','template']);
    if(j['ordinal']!=ordinal)invalid();
    final id=uuid(j['slideId']);
    final result=EditSlide(key:id,id:id,title:string(j['title']),body:string(j['body']),notes:string(j['speakerNotes']),template:string(j['template']));
    if(!result.valid)invalid();return result;
  }
  bool get valid=>draftTitleValid(title)&&draftBodyValid(body)&&draftBodyValid(notes)&&draftTemplates.contains(template);
  EditSlide edit({String? title,String? body,String? notes,String? template})=>EditSlide(key:key,id:id,title:title??this.title,body:body??this.body,notes:notes??this.notes,template:template??this.template);
  EditSlide withId(String? value)=>EditSlide(key:key,id:value,title:title,body:body,notes:notes,template:template);
  Json get json=>{'slideId':id,'title':title,'body':normalizeDraftText(body),'speakerNotes':normalizeDraftText(notes),'template':template};
}
class DraftSummary {
  final String id,deckId,roomId,title;
  final int revision,version,count;
  final String? source;
  final DateTime? approvedAt;
  const DraftSummary._(this.id,this.deckId,this.roomId,this.title,this.revision,this.version,this.count,this.source,this.approvedAt);
  factory DraftSummary.parse(Object? raw,String room){
    final j=object(raw,['revisionId','deckId','roomId','title','revision','draftVersion','sourceRevisionId','approvedAt','slideCount']);
    final count=sequence(j['slideCount']),title=string(j['title']);
    if(uuid(j['roomId'])!=room||count>maxDraftSlides||!draftTitleValid(title))invalid();
    final approved=j['approvedAt']==null?null:time(j['approvedAt']);
    if(approved!=null&&count==0)invalid();
    return DraftSummary._(uuid(j['revisionId']),uuid(j['deckId']),room,title,_version(j['revision']),_version(j['draftVersion']),count,j['sourceRevisionId']==null?null:uuid(j['sourceRevisionId']),approved);
  }
  bool get approved=>approvedAt!=null;
  bool same(DraftSummary other)=>id==other.id&&deckId==other.deckId&&roomId==other.roomId&&revision==other.revision;
}
class DraftView {
  final DraftSummary meta;
  final List<EditSlide> slides;
  const DraftView._(this.meta,this.slides);
  factory DraftView.parse(Object? raw,String room,{String? expectedId}){
    final j=object(raw,['revisionId','deckId','roomId','title','revision','draftVersion','sourceRevisionId','approvedAt','slides']);
    if(j['slides'] is! List)invalid();
    final rows=j['slides'] as List;
    if(rows.length>maxDraftSlides)invalid();
    final summary=Map<String,dynamic>.from(j)..remove('slides')..['slideCount']=rows.length;
    final meta=DraftSummary.parse(summary,room);
    if(expectedId!=null&&meta.id!=expectedId)invalid();
    final slides=List<EditSlide>.unmodifiable([for(var i=0;i<rows.length;i++)EditSlide.parse(rows[i],i+1)]);
    if(slides.map((s)=>s.id).toSet().length!=slides.length)invalid();
    return DraftView._(meta,slides);
  }
}
class DraftPage {
  final List<DraftSummary> revisions;
  final String? cursor;
  const DraftPage._(this.revisions,this.cursor);
  factory DraftPage.parse(Object? raw,String room){
    final j=object(raw,['revisions','nextCursor']);
    final rows=list(j['revisions'],(v)=>DraftSummary.parse(v,room));
    final cursor=j['nextCursor']==null?null:uuid(j['nextCursor']);
    if(rows.length>50||rows.map((r)=>r.id).toSet().length!=rows.length||cursor!=null&&(rows.length!=50||rows.last.id!=cursor))invalid();
    return DraftPage._(rows,cursor);
  }
}
class DraftEdit {
  final DraftView base;
  final String title;
  final List<EditSlide> slides;
  final int epoch,savedEpoch;
  DraftEdit._(this.base,this.title,List<EditSlide> rows,this.epoch,this.savedEpoch):slides=List.unmodifiable(rows);
  factory DraftEdit.open(DraftView d)=>DraftEdit._(d,d.meta.title,d.slides,0,0);
  bool get dirty=>epoch!=savedEpoch;
  bool get valid=>draftTitleValid(title)&&slides.isNotEmpty&&slides.length<=maxDraftSlides&&slides.every((s)=>s.valid);
  Json get json=>{'title':title,'expectedDraftVersion':base.meta.version,'slides':slides.map((s)=>s.json).toList()};
  DraftEdit edit({String? title,List<EditSlide>? slides})=>DraftEdit._(base,title??this.title,slides??this.slides,epoch+1,savedEpoch);
  DraftEdit acknowledge(DraftEdit sent,DraftView remote){
    if(!sent.base.meta.same(remote.meta)||remote.meta.approved||remote.meta.version!=sent.base.meta.version+1||remote.meta.title!=sent.title||remote.slides.length!=sent.slides.length)invalid();
    final ids=<String,String>{};
    for(var i=0;i<sent.slides.length;i++){
      final local=sent.slides[i],server=remote.slides[i];
      if(local.id!=null&&local.id!=server.id||jsonEncode(local.withId(server.id).json)!=jsonEncode(server.json))invalid();
      ids[local.key]=server.id!;
    }
    return DraftEdit._(remote,title,[for(final s in slides)s.withId(ids[s.key]??s.id)],epoch,sent.epoch);
  }
  DraftEdit rebase(DraftView remote){
    if(!base.meta.same(remote.meta)||remote.meta.approved||remote.meta.version<base.meta.version)invalid();
    final ids=remote.slides.map((s)=>s.id).toSet();
    return DraftEdit._(remote,title,[for(final s in slides)s.withId(ids.contains(s.id)?s.id:null)],epoch+1,savedEpoch);
  }
}
List<EditSlide> parsePastedSlides(String text){
  if(text.runes.length>maxPaste)throw const FormatException('PASTE_LIMIT');
  final groups=normalizeDraftText(text).split(RegExp(r'\n[ \t]*---[ \t]*\n')).where((s)=>s.trim().isNotEmpty).toList();
  final rows=<EditSlide>[];
  for(final group in groups){
    final lines=group.trim().split('\n');
    rows.add(EditSlide.create(title:lines.first,body:lines.skip(1).join('\n'),template:rows.isEmpty?'title':'content'));
  }
  if(rows.isEmpty||rows.length>maxDraftSlides||rows.any((s)=>!s.valid))throw const FormatException('INVALID_PASTE');
  return rows;
}
