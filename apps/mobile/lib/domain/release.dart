import 'models.dart';

enum HintKind {changed,ended}
class Hint {
  final String sessionId;
  final int seq;
  final HintKind kind;
  Hint._(this.sessionId,this.seq,this.kind);
  static Hint? parse(Object? raw,String sessionId,HintKind kind){
    try{
      final j=object(raw,['sessionId','sequence','kind']);
      if(uuid(j['sessionId'])!=sessionId||j['kind']!=(kind==HintKind.changed?'session.changed':'session.ended'))return null;
      return Hint._(sessionId,sequence(j['sequence']),kind);
    }catch(_){return null;}
  }
}
/// Socket hints can only raise the required snapshot sequence. They never
/// change slide content, release history, or the independent review cursor.
class ReleaseReducer {
  Snapshot _snapshot;
  int _watermark;
  String? _reviewId;
  ReleaseReducer(Snapshot initial):_snapshot=initial,_watermark=initial.seq{
    if(initial.ended)invalid();
  }
  Snapshot get snapshot=>_snapshot;
  int get watermark=>_watermark;
  bool get following=>_reviewId==null;
  String? get selectedId=>_reviewId??_snapshot.current?.id;
  bool hint(Hint h){
    if(_snapshot.ended||h.sessionId!=_snapshot.sessionId||h.seq<=_watermark)return false;
    _watermark=h.seq;return true;
  }
  bool apply(Snapshot next){
    if(_snapshot.ended||next.sessionId!=_snapshot.sessionId||next.seq<_watermark||next.seq<_snapshot.seq)return false;
    if(next.ended){
      if(next.seq<=_snapshot.seq)return false;
      _snapshot=next;_watermark=next.seq;_reviewId=null;return true;
    }
    final byId={for(final r in next.released)r.id:r.ordinal};
    if(_snapshot.released.any((r)=>byId[r.id]!=r.ordinal))return false;
    if(next.seq==_snapshot.seq&&(next.current?.id!=_snapshot.current?.id||next.released.length!=_snapshot.released.length))return false;
    _snapshot=next;_watermark=next.seq;return true;
  }
  bool review(String slideId){
    if(!_snapshot.allows(slideId))return false;
    _reviewId=slideId;return true;
  }
  void follow()=>_reviewId=null;
}
