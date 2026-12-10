// Role-filtered wire DTOs. No raw deck, storage key or private host fields
// are accepted by participant parsers.
import 'dart:math';

typedef Json = Map<String, dynamic>;
Never invalid() => throw const FormatException('INVALID_RESPONSE');
Json object(Object? value, List<String> keys) {
  if (value is! Map || value.length != keys.length ||
      !keys.every(value.containsKey)) invalid();
  return Map<String, dynamic>.from(value);
}
String string(Object? value) => value is String ? value : invalid();
String uuid(Object? value) {
  final s = string(value);
  if (!RegExp(r'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$').hasMatch(s)) invalid();
  return s;
}
int sequence(Object? value) => value is int && value >= 0 && value <= 9007199254740991 ? value : invalid();
int positive(Object? value) {
  final n = sequence(value);
  if (n == 0) invalid();
  return n;
}
List<T> list<T>(Object? value, T Function(Object?) parse) {
  if (value is! List) invalid();
  return List<T>.unmodifiable(value.map(parse));
}
DateTime time(Object? value) {
  final text = string(value);
  if (!text.endsWith('Z')) invalid();
  return DateTime.tryParse(text)?.toUtc() ?? invalid();
}
bool boolean(Object? value) => value is bool ? value : invalid();
String newCommandId() {
  final r = Random.secure();
  final bytes = List<int>.generate(16, (_) => r.nextInt(256));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  final h = bytes.map((b) => b.toRadixString(16).padLeft(2, '0')).join();
  return '${h.substring(0,8)}-${h.substring(8,12)}-${h.substring(12,16)}-${h.substring(16,20)}-${h.substring(20)}';
}
class Slide {
  final String id, title, body;
  final List<String> assets;
  Slide._(this.id, this.title, this.body, this.assets);
  factory Slide.parse(Object? value) {
    final j = object(value, ['slideId','title','body','authorizedAssetIds']);
    final assets = list(j['authorizedAssetIds'], uuid);
    if (assets.toSet().length != assets.length) invalid();
    return Slide._(uuid(j['slideId']),string(j['title']),string(j['body']),assets);
  }
}
class ReleasedSlide {
  final String id;
  final int ordinal;
  ReleasedSlide._(this.id,this.ordinal);
  factory ReleasedSlide.parse(Object? value) {
    final j = object(value,['slideId','ordinal']);
    return ReleasedSlide._(uuid(j['slideId']),positive(j['ordinal']));
  }
}
class Snapshot {
  final String sessionId;
  final int seq;
  final Slide? current;
  final List<ReleasedSlide> released;
  bool get ended => current == null;
  Snapshot._(this.sessionId,this.seq,this.current,this.released);
  factory Snapshot.parse(Object? value,String sessionId) {
    if(value is! Map) invalid();
    if(value['state']=='ended'){
      final j=object(value,['sessionId','state','sequence']);
      if(uuid(j['sessionId'])!=sessionId) invalid();
      return Snapshot._(sessionId,sequence(j['sequence']),null,const []);
    }
    final j=object(value,['sessionId','state','sequence','currentSlideId','currentSlide','releasedSlides']);
    if(j['state']!='live'||uuid(j['sessionId'])!=sessionId) invalid();
    final slide=Slide.parse(j['currentSlide']);
    final released=list(j['releasedSlides'],ReleasedSlide.parse);
    final seen=<String>{};var last=0;
    for(final r in released){
      if(r.ordinal<=last||!seen.add(r.id)) invalid();
      last=r.ordinal;
    }
    if(slide.id!=uuid(j['currentSlideId'])||!seen.contains(slide.id)) invalid();
    return Snapshot._(sessionId,sequence(j['sequence']),slide,released);
  }
  bool allows(String slideId)=>!ended&&released.any((s)=>s.id==slideId);
}
enum IdentityKind {teacher,participant}
/// Memory-only capability. Clearing it invalidates future client requests;
/// actual authorization is always performed by the backend.
class Identity {
  String? _token;
  final IdentityKind kind;
  final String subjectId;
  final String? sessionId;
  final DateTime expiresAt;
  Identity._(this._token,this.kind,this.subjectId,this.sessionId,this.expiresAt);
  bool get usable=>_token!=null&&DateTime.now().isBefore(expiresAt);
  String get bearer {
    if(!usable) throw StateError('CREDENTIAL_UNAVAILABLE');
    return _token!;
  }
  void clear()=>_token=null;
  factory Identity.teacher(Object? value,String token){
    final j=object(value,['kind','userId','teacherEntitled','expiresAt']);
    if(j['kind']!='user'||j['teacherEntitled']!=true)invalid();
    final expiry=time(j['expiresAt']);
    if(!DateTime.now().isBefore(expiry))invalid();
    return Identity._(token,IdentityKind.teacher,uuid(j['userId']),null,expiry);
  }
  @override
  String toString()=>'Identity(${kind.name}, redacted)';
}
class GuestJoin {
  final Identity identity;
  final Snapshot snapshot;
  GuestJoin._(this.identity,this.snapshot);
  factory GuestJoin.parse(Object? value){
    final j=object(value,['sessionId','membershipId','role','token','expiresAt','snapshot']);
    final sid=uuid(j['sessionId']), token=string(j['token']),expiry=time(j['expiresAt']);
    if(j['role']!='participant'||!RegExp(r'^pfg1_[A-Za-z0-9_-]{43}$').hasMatch(token)||!DateTime.now().isBefore(expiry))invalid();
    final snap=Snapshot.parse(j['snapshot'],sid);
    if(snap.ended)invalid();
    return GuestJoin._(Identity._(token,IdentityKind.participant,uuid(j['membershipId']),sid,expiry),snap);
  }
}
class Room {
  final String id,name;
  Room._(this.id,this.name);
  factory Room.parse(Object? value){
    final j=object(value,['roomId','name']);
    return Room._(uuid(j['roomId']),string(j['name']));
  }
}
class Revision {
  final String id,roomId,title;
  final int version;
  Revision._(this.id,this.roomId,this.title,this.version);
  factory Revision.parse(Object? value){
    final j=object(value,['revisionId','roomId','title','revision']);
    return Revision._(uuid(j['revisionId']),uuid(j['roomId']),string(j['title']),positive(j['revision']));
  }
}
class ActiveSession {
  final String id,roomId,title;
  ActiveSession._(this.id,this.roomId,this.title);
  factory ActiveSession.parse(Object? value){
    final j=object(value,['sessionId','roomId','title']);
    return ActiveSession._(uuid(j['sessionId']),uuid(j['roomId']),string(j['title']));
  }
}
class Workspace {
  final List<Room> rooms;
  final List<Revision> revisions;
  final List<ActiveSession> sessions;
  final bool limited;
  Workspace._(this.rooms,this.revisions,this.sessions,this.limited);
  factory Workspace.parse(Object? value){
    final j=object(value,['rooms','revisions','sessions','limited']);
    final rooms=list(j['rooms'],Room.parse), revisions=list(j['revisions'],Revision.parse),sessions=list(j['sessions'],ActiveSession.parse);
    final ids=rooms.map((r)=>r.id).toSet();
    if(ids.length!=rooms.length||revisions.any((r)=>!ids.contains(r.roomId))||sessions.any((s)=>!ids.contains(s.roomId)))invalid();
    return Workspace._(rooms,revisions,sessions,boolean(j['limited']));
  }
}
class SessionStart {
  final String code;
  final DateTime expiresAt;
  final Snapshot snapshot;
  SessionStart._(this.code,this.expiresAt,this.snapshot);
  factory SessionStart.parse(Object? value){
    final j=object(value,['sessionId','joinCode','joinExpiresAt','snapshot']);
    final code=string(j['joinCode']),snap=Snapshot.parse(j['snapshot'],uuid(j['sessionId']));
    if(!RegExp(r'^[A-HJ-NP-Z2-9]{12}$').hasMatch(code)||snap.ended)invalid();
    return SessionStart._(code,time(j['joinExpiresAt']),snap);
  }
}
class OutlineItem {
  final String id,title;
  final int ordinal;
  OutlineItem._(this.id,this.title,this.ordinal);
  factory OutlineItem.parse(Object? value){
    final j=object(value,['slideId','ordinal','title']);
    return OutlineItem._(uuid(j['slideId']),string(j['title']),positive(j['ordinal']));
  }
}
class Presenter {
  final String sessionId,speakerNotes;
  final int seq;
  final Slide current;
  final Slide? next;
  final List<OutlineItem> outline;
  Presenter._(this.sessionId,this.seq,this.current,this.speakerNotes,this.next,this.outline);
  factory Presenter.parse(Object? value,String sessionId){
    final j=object(value,['sessionId','sequence','currentSlide','speakerNotes','nextSlide','outline']);
    if(uuid(j['sessionId'])!=sessionId)invalid();
    final current=Slide.parse(j['currentSlide']),next=j['nextSlide']==null?null:Slide.parse(j['nextSlide']);
    final outline=list(j['outline'],OutlineItem.parse);
    var previous=0;final ids=<String>{};
    for(final item in outline){if(item.ordinal<=previous||!ids.add(item.id))invalid();previous=item.ordinal;}
    final pos=outline.indexWhere((s)=>s.id==current.id);
    if(pos<0||(pos+1<outline.length?next?.id!=outline[pos+1].id:next!=null))invalid();
    return Presenter._(sessionId,sequence(j['sequence']),current,string(j['speakerNotes']),next,outline);
  }
}
enum Move {next,previous,jump}
class HostCommand {
  final String id;
  final int expected;
  final Move? move; // null means end
  final String? target;
  HostCommand._(this.id,this.expected,this.move,this.target);
  factory HostCommand.move(int expected,Move move,{String? target}){
    sequence(expected);
    if(move==Move.jump){uuid(target);}else if(target!=null){invalid();}
    return HostCommand._(newCommandId(),expected,move,target);
  }
  factory HostCommand.end(int expected)=>HostCommand._(newCommandId(),sequence(expected),null,null);
  Json get body=>{'commandId':id,'expectedSequence':expected,if(move!=null)'action':move!.name,if(target!=null)'slideId':target};
}
class CommandReceipt {
  final String id,currentSlideId;
  final int seq;
  CommandReceipt._(this.id,this.seq,this.currentSlideId);
  factory CommandReceipt.parse(Object? value,HostCommand command){
    final j=object(value,['commandId','sequence','currentSlideId']);
    final id=uuid(j['commandId']),seq=sequence(j['sequence']),slide=uuid(j['currentSlideId']);
    if(id!=command.id||seq!=command.expected+1||(command.target!=null&&slide!=command.target))invalid();
    return CommandReceipt._(id,seq,slide);
  }
}
const maxNoteLength=50000,maxNoteVersion=2147483647;
bool validNote(String value){
  var count=0;
  for(var i=0;i<value.length;i++){
    final c=value.codeUnitAt(i);
    if(c==0)return false;
    if(c>=0xd800&&c<=0xdbff){
      if(++i>=value.length)return false;
      final low=value.codeUnitAt(i);if(low<0xdc00||low>0xdfff)return false;
    }else if(c>=0xdc00&&c<=0xdfff){return false;}
    if(++count>maxNoteLength)return false;
  }
  return true;
}
class Note {
  final String body;
  final int version;
  const Note(this.body,this.version);
  factory Note.parse(Object? value){
    final j=object(value,['body','version']);
    final body=string(j['body']),v=sequence(j['version']);
    if(!validNote(body)||v>maxNoteVersion||(v==0&&body.isNotEmpty))invalid();
    return Note(body,v);
  }
}
class NoteWrite {
  final String body;
  final int expectedVersion;
  NoteWrite(this.body,this.expectedVersion){
    if(!validNote(body)||expectedVersion<0||expectedVersion>maxNoteVersion)invalid();
  }
  Json get json=>{'body':body,'expectedVersion':expectedVersion};
}
