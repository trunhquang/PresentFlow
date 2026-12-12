// Native Dart VM transport; intentionally not a Flutter Web implementation.
import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';
import '../domain/models.dart';
import '../domain/authoring.dart';
import '../domain/pptx_import.dart';

class ApiFailure implements Exception {
  final int status;
  final String code;
  const ApiFailure(this.status,this.code);
  bool get denied=>status==401||status==403;
  @override
  String toString()=>'ApiFailure($status, $code)';
}
Uri trustedOrigin(String value,{bool allowDevelopmentHttp=false}){
  final u=Uri.tryParse(value);
  if(u==null||!u.hasAuthority||u.host.isEmpty||u.userInfo.isNotEmpty||u.hasQuery||u.hasFragment||(u.path!=''&&u.path!='/'))throw ArgumentError('Invalid API origin');
  final dev=allowDevelopmentHttp&&u.scheme=='http'&&['localhost','127.0.0.1','::1','10.0.2.2'].contains(u.host);
  if(u.scheme!='https'&&!dev)throw ArgumentError('HTTPS origin required');
  return Uri.parse(u.origin);
}
const _maxAsset=8*1024*1024,_maxJson=8*1024*1024;
class _Wire {
  final int status;
  final String type,disposition;
  final Uint8List bytes;
  _Wire(this.status,this.type,this.disposition,this.bytes);
}
class AssetBytes {
  final Uint8List bytes;
  final String mediaType,extension;
  final bool attachment;
  AssetBytes._(this.bytes,this.mediaType,this.extension,this.attachment);
}
class PresentFlowApi {
  final Uri origin;
  final Duration timeout;
  bool _closed=false;
  final _clients=<HttpClient>{};
  PresentFlowApi(String origin,{bool allowDevelopmentHttp=false,this.timeout=const Duration(seconds:12)}):origin=trustedOrigin(origin,allowDevelopmentHttp:allowDevelopmentHttp);
  void close(){
    _closed=true;
    for(final c in _clients){c.close(force:true);}
    _clients.clear();
  }
  Future<_Wire> _send(String method,String path,{String? token,Identity? identity,Json? body,int limit=_maxJson,Uint8List? pptx,int? draftVersion,Duration? requestTimeout})async{
    if(_closed)throw const ApiFailure(503,'CLIENT_CLOSED');
    if(identity!=null&&!identity.usable)throw const ApiFailure(401,'UNAUTHORIZED');
    final bearer=identity?.bearer??token;
    if(bearer!=null&&(bearer.length>8192||!RegExp(r'^[A-Za-z0-9_.-]+$').hasMatch(bearer)))throw const ApiFailure(401,'UNAUTHORIZED');
    final deadline=requestTimeout??timeout;
    final c=HttpClient()..connectionTimeout=deadline..findProxy=((_)=>'DIRECT');
    _clients.add(c);
    Future<_Wire> perform()async{
      final req=await c.openUrl(method,origin.resolve(path));
      req.followRedirects=false;
      req.headers.set(HttpHeaders.cacheControlHeader,'no-store');
      if(bearer!=null)req.headers.set(HttpHeaders.authorizationHeader,'Bearer $bearer');
      if(pptx!=null){
        if(body!=null||draftVersion==null||pptx.isEmpty||pptx.length>pptxMaxBytes)throw const ApiFailure(422,'INVALID_INPUT');
        req.headers.set(HttpHeaders.contentTypeHeader,pptxMime);
        req.headers.set('X-PF-Draft-Version',draftVersion.toString());
        req.contentLength=pptx.length;req.add(pptx);
      }else if(body!=null){req.headers.contentType=ContentType.json;req.add(utf8.encode(jsonEncode(body)));}
      final res=await req.close();
      final max=res.statusCode>=200&&res.statusCode<300?limit:65536;
      if(res.contentLength>max)throw const ApiFailure(503,'INVALID_RESPONSE');
      final builder=BytesBuilder(copy:false);var total=0;
      await for(final chunk in res){
        total+=chunk.length;if(total>max)throw const ApiFailure(503,'INVALID_RESPONSE');builder.add(chunk);
      }
      if(_closed||identity!=null&&!identity.usable)throw const ApiFailure(401,'UNAUTHORIZED');
      final wire=_Wire(res.statusCode,res.headers.contentType?.mimeType??'',res.headers.value('content-disposition')??'',builder.takeBytes());
      if(wire.status<200||wire.status>=300){
        var code='SERVICE_UNAVAILABLE';
        try{
          final error=object(jsonDecode(utf8.decode(wire.bytes)),['code','message']);
          final candidate=string(error['code']);
          if(RegExp(r'^[A-Z_]{1,64}$').hasMatch(candidate))code=candidate;
        }catch(_){/* Never expose arbitrary upstream bodies. */}
        throw ApiFailure(wire.status,code);
      }
      return wire;
    }
    try{return await perform().timeout(deadline);}
    on ApiFailure{rethrow;}
    catch(_){throw const ApiFailure(503,'CONNECTION_LOST');}
    finally{c.close(force:true);_clients.remove(c);}
  }
  Future<Object?> _json(String method,String path,{Identity? identity,String? token,Json? body,int status=200})async{
    final w=await _send(method,path,identity:identity,token:token,body:body);
    if(w.status!=status||w.type!='application/json')throw const ApiFailure(503,'INVALID_RESPONSE');
    try{return jsonDecode(utf8.decode(w.bytes));}catch(_){throw const ApiFailure(503,'INVALID_RESPONSE');}
  }
  String _session(Identity i,String id,String resource,{bool teacher=false,bool participant=false}){
    uuid(id);
    if(teacher&&i.kind!=IdentityKind.teacher||participant&&i.kind!=IdentityKind.participant||i.kind==IdentityKind.participant&&i.sessionId!=id)throw const ApiFailure(403,'FORBIDDEN');
    return '/v1/sessions/$id/$resource';
  }
  void _teacher(Identity i){if(i.kind!=IdentityKind.teacher)throw const ApiFailure(403,'FORBIDDEN');}
  Future<Identity> authenticateTeacher(String token)async{
    final j=await _json('GET','/v1/auth/me',token:token);
    if(j is Map&&j['kind']=='user'&&j['teacherEntitled']==false)throw const ApiFailure(403,'FORBIDDEN');
    return Identity.teacher(j,token);
  }
  Future<GuestJoin> join(String code,String displayName)async{
    final normalized=code.trim().toUpperCase(),name=displayName.trim();
    if(!RegExp(r'^[A-HJ-NP-Z2-9]{12}$').hasMatch(normalized)||name.isEmpty||name.runes.length>120)throw const ApiFailure(422,'INVALID_INPUT');
    return GuestJoin.parse(await _json('POST','/v1/join',body:{'code':normalized,'displayName':name},status:201));
  }
  Future<Workspace> workspace(Identity i)async{
    _teacher(i);return Workspace.parse(await _json('GET','/v1/teacher/workspace',identity:i));
  }
  Future<Room> createRoom(Identity i,String name)async{
    _teacher(i);return Room.parse(await _json('POST','/v1/rooms',identity:i,body:{'name':name},status:201));
  }
  Future<SessionStart> start(Identity i,String room,String revision)async{
    _teacher(i);return SessionStart.parse(await _json('POST','/v1/rooms/${uuid(room)}/sessions',identity:i,body:{'deckRevisionId':uuid(revision)},status:201));
  }
  Future<Snapshot> snapshot(Identity i,String id)async=>Snapshot.parse(await _json('GET',_session(i,id,'snapshot'),identity:i),id);
  Future<Presenter> presenter(Identity i,String id)async=>Presenter.parse(await _json('GET',_session(i,id,'presenter',teacher:true),identity:i),id);
  Future<Slide> slide(Identity i,String session,String id)async{
    final slide=Slide.parse(await _json('GET',_session(i,session,'slides/${uuid(id)}'),identity:i));
    if(slide.id!=id)invalid();
    return slide;
  }
  Future<CommandReceipt> move(Identity i,String id,HostCommand command)async{
    if(command.move==null)throw ArgumentError('Move required');
    return CommandReceipt.parse(await _json('POST',_session(i,id,'commands',teacher:true),identity:i,body:command.body),command);
  }
  Future<Snapshot> end(Identity i,String id,HostCommand command)async{
    if(command.move!=null)throw ArgumentError('End required');
    final s=Snapshot.parse(await _json('POST',_session(i,id,'end',teacher:true),identity:i,body:command.body),id);
    if(!s.ended||s.seq!=command.expected+1)invalid();
    return s;
  }
  Future<Note> note(Identity i,String session,String slide)async=>Note.parse(await _json('GET',_session(i,session,'slides/${uuid(slide)}/note',participant:true),identity:i));
  Future<Note> saveNote(Identity i,String session,String slide,NoteWrite write)async{
    final n=Note.parse(await _json('PUT',_session(i,session,'slides/${uuid(slide)}/note',participant:true),identity:i,body:write.json));
    if(n.body!=write.body||n.version!=write.expectedVersion+1)invalid();
    return n;
  }
  Future<DraftPage> draftPage(Identity i,String room,{String? cursor})async{
    _teacher(i);return DraftPage.parse(await _json('GET','/v1/rooms/'+uuid(room)+'/decks'+(cursor==null?'':'?cursor='+uuid(cursor)),identity:i),room);
  }
  Future<DraftView> createDraft(Identity i,String room,String title)async{
    _teacher(i);if(!draftTitleValid(title))throw const ApiFailure(422,'INVALID_INPUT');
    final d=DraftView.parse(await _json('POST','/v1/rooms/'+uuid(room)+'/decks',identity:i,body:{'title':title},status:201),room);
    if(d.meta.version!=1||d.meta.revision!=1||d.meta.approved||d.meta.source!=null||d.slides.isNotEmpty||d.meta.title!=title)invalid();
    return d;
  }
  Future<DraftView> draft(Identity i,String room,String id)async{
    _teacher(i);return DraftView.parse(await _json('GET','/v1/drafts/'+uuid(id),identity:i),uuid(room),expectedId:id);
  }
  Future<DraftView> saveDraft(Identity i,DraftEdit edit)async{
    _teacher(i);if(!edit.valid||edit.base.meta.approved)throw const ApiFailure(422,'INVALID_INPUT');
    if(utf8.encode(jsonEncode(edit.json)).length>12*1024*1024)throw const ApiFailure(413,'PAYLOAD_TOO_LARGE');
    final m=edit.base.meta;
    return DraftView.parse(await _json('PUT','/v1/drafts/'+uuid(m.id),identity:i,body:edit.json),m.roomId,expectedId:m.id);
  }
  Future<DraftView> approveDraft(Identity i,DraftView base)async{
    _teacher(i);final m=base.meta;
    final d=DraftView.parse(await _json('POST','/v1/drafts/'+uuid(m.id)+'/approve',identity:i,body:{'expectedDraftVersion':m.version}),m.roomId,expectedId:m.id);
    if(!m.same(d.meta)||!d.meta.approved||d.meta.version!=m.version||d.meta.title!=m.title||
      jsonEncode(d.slides.map((s)=>s.json).toList())!=jsonEncode(base.slides.map((s)=>s.json).toList()))invalid();
    return d;
  }
  Future<DraftView> cloneDraft(Identity i,DraftView base)async{
    _teacher(i);final m=base.meta;
    final d=DraftView.parse(await _json('POST','/v1/drafts/'+uuid(m.id)+'/clone',identity:i,body:{'expectedDraftVersion':m.version},status:201),m.roomId);
    final old=base.slides.map((s)=>s.id).toSet();
    if(d.meta.id==m.id||d.meta.deckId!=m.deckId||d.meta.source!=m.id||d.meta.revision<=m.revision||d.meta.approved||d.meta.version!=1||d.meta.title!=m.title||
      d.slides.any((s)=>old.contains(s.id))||jsonEncode(d.slides.map((s)=>s.withId(null).json).toList())!=jsonEncode(base.slides.map((s)=>s.withId(null).json).toList()))invalid();
    return d;
  }
  Future<void> deleteDraft(Identity i,DraftView base)async{
    _teacher(i);final m=base.meta;
    final w=await _send('DELETE','/v1/drafts/'+uuid(m.id),identity:i,body:{'expectedDraftVersion':m.version});
    if(w.status!=204||w.bytes.isNotEmpty)invalid();
  }
  String _importPath(DraftView d)=>'/v1/drafts/'+uuid(d.meta.id)+'/import-jobs';
  Future<ImportCandidate?> getImport(Identity i,DraftView d)async{
    _teacher(i);return ImportCandidate.parse(await _json('GET',_importPath(d),identity:i),d.meta.id);
  }
  Future<ImportCandidate> uploadImport(Identity i,DraftView d,Uint8List bytes)async{
    _teacher(i);if(bytes.length>pptxMaxBytes)throw const ApiFailure(413,'PAYLOAD_TOO_LARGE');
    if(bytes.isEmpty||d.meta.approved)throw const ApiFailure(422,'INVALID_INPUT');
    final w=await _send('POST',_importPath(d),identity:i,pptx:bytes,draftVersion:d.meta.version,requestTimeout:const Duration(seconds:55));
    if(w.status!=201||w.type!='application/json')invalid();
    final c=ImportCandidate.parse(jsonDecode(utf8.decode(w.bytes)),d.meta.id);
    if(c==null||c.sourceVersion!=d.meta.version||c.expired)invalid();
    return c;
  }
  Future<void> cancelImport(Identity i,DraftView d,ImportCandidate c)async{
    _teacher(i);if(c.revisionId!=d.meta.id)invalid();
    final w=await _send('DELETE',_importPath(d),identity:i,body:{'importId':c.id});
    if(w.status!=204||w.bytes.isNotEmpty)invalid();
  }
  Future<DraftView> applyImport(Identity i,DraftView d,ImportCandidate c,String mode)async{
    _teacher(i);if(c.revisionId!=d.meta.id||!['append','replace'].contains(mode)||c.sourceVersion!=d.meta.version||c.expired||d.meta.approved)invalid();
    final m=d.meta;
    final result=DraftView.parse(await _json('POST',_importPath(d)+'/apply',identity:i,body:{'importId':c.id,'expectedDraftVersion':m.version,'mode':mode}),m.roomId,expectedId:m.id);
    final expected=[if(mode=='append')...d.slides,...c.slides.map((s)=>s.slide)];
    final old=d.slides.map((s)=>s.id).toSet();
    if(!m.same(result.meta)||result.meta.source!=m.source||result.meta.approved||result.meta.version!=m.version+1||result.meta.title!=m.title||result.slides.length!=expected.length)invalid();
    for(var j=0;j<expected.length;j++){
      final e=expected[j],r=result.slides[j];
      if(e.id!=null?r.id!=e.id:old.contains(r.id))invalid();
      if(jsonEncode(e.withId(null).json)!=jsonEncode(r.withId(null).json))invalid();
    }
    return result;
  }
  Future<AssetBytes> asset(Identity i,String session,String id)async{
    final w=await _send('GET',_session(i,session,'assets/${uuid(id)}'),identity:i,limit:_maxAsset);
    const extensions={'image/png':'png','image/jpeg':'jpg','image/webp':'webp','text/plain':'txt'};
    final ext=extensions[w.type];
    if(w.status!=200||w.bytes.isEmpty||ext==null)invalid();
    final attachment=w.disposition.startsWith('attachment;');
    if(!attachment&&!w.disposition.startsWith('inline;'))invalid();
    if(w.type=='text/plain'){
      if(!attachment)invalid();
      try{utf8.decode(w.bytes);}catch(_){invalid();}
    }
    return AssetBytes._(w.bytes,w.type,ext,attachment);
  }
}
