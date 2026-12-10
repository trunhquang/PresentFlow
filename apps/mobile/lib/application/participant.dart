import 'dart:async';
import '../domain/models.dart';
import '../domain/release.dart';
import '../infrastructure/api.dart';
import '../infrastructure/realtime.dart';

enum LinkState {connecting,syncing,realtime,httpFallback,offline,paused,terminal}
enum TerminalReason {ended,denied,expired,left}
/// Own one membership. UI in F001-14 observes changes, calls pause/resume for
/// lifecycle, and disposes on leave. No persisted tokens or protected assets.
class ParticipantController {
  final PresentFlowApi api;
  final Identity identity;
  final LinkFactory linkFactory;
  ReleaseReducer? _reducer;
  RealtimeLink? _link;
  final _updates=StreamController<void>.broadcast(sync:true);
  Timer? _timer;
  LinkState _state=LinkState.connecting;
  TerminalReason? _terminal;
  bool _running=false,_dirty=false,_ready=false,_access=false,_paused=true,_disposed=false;
  int _generation=0,_socketGeneration=0;
  DateTime _lastAttempt=DateTime.fromMillisecondsSinceEpoch(0),_nextConnect=DateTime.fromMillisecondsSinceEpoch(0);
  ParticipantController(this.api,GuestJoin join,this.linkFactory):identity=join.identity,_reducer=ReleaseReducer(join.snapshot);
  Stream<void> get changes=>_updates.stream;
  Snapshot? get snapshot=>_reducer?.snapshot;
  String? get selectedId=>_reducer?.selectedId;
  bool get following=>_reducer?.following??true;
  LinkState get state=>_state;
  TerminalReason? get terminal=>_terminal;
  bool get accessReady=>_access&&_terminal==null&&!_paused&&identity.usable;
  String get sessionId=>identity.sessionId!;
  void _notify(){if(!_disposed)_updates.add(null);}
  void _set(LinkState s){_state=s;_notify();}
  void _dropLink(){
    _socketGeneration++;
    final link=_link;_link=null;_ready=false;
    link?.dispose();
  }
  void _connect(){
    if(_disposed||_paused||_terminal!=null||_link!=null||DateTime.now().isBefore(_nextConnect))return;
    final epoch=++_socketGeneration;
    bool valid()=>!_disposed&&!_paused&&_terminal==null&&epoch==_socketGeneration;
    try{
      _link=linkFactory(identity,sessionId,(){
        if(!valid())return;
        _ready=true;_set(LinkState.syncing);unawaited(refresh());
      },(hint){
        if(!valid()||!(_reducer?.hint(hint)??false))return;
        _set(LinkState.syncing);unawaited(refresh());
      },(){
        if(!valid())return;
        _dropLink();_access=false;
        _nextConnect=DateTime.now().add(const Duration(seconds:2));
        _set(LinkState.syncing);unawaited(refresh());
      });
      _link!.connect();
    }catch(_){
      _dropLink();_nextConnect=DateTime.now().add(const Duration(seconds:2));
    }
  }
  void start()=>resume();
  void resume(){
    if(_disposed||_terminal!=null||!_paused)return;
    if(!identity.usable){_finish(TerminalReason.expired);return;}
    _paused=false;_generation++;_access=false;
    _nextConnect=DateTime.fromMillisecondsSinceEpoch(0);
    _set(LinkState.syncing);_connect();
    _timer=Timer.periodic(const Duration(seconds:1),(_)=>_tick());
    unawaited(refresh());
  }
  void pause(){
    if(_paused||_terminal!=null)return;
    _paused=true;_generation++;_access=false;_dirty=false;_timer?.cancel();_dropLink();_set(LinkState.paused);
  }
  void _tick(){
    if(_paused||_terminal!=null)return;
    if(!identity.usable){_finish(TerminalReason.expired);return;}
    _connect();
    final interval=_ready&&_state==LinkState.realtime?10:4;
    if(DateTime.now().difference(_lastAttempt).inSeconds>=interval)unawaited(refresh());
  }
  Future<void> refresh()async{
    if(_disposed||_paused||_terminal!=null)return;
    if(!identity.usable){_finish(TerminalReason.expired);return;}
    _dirty=true;
    if(_running)return;
    _running=true;
    final epoch=_generation;
    try{
      for(var i=0;i<2&&_dirty&&!_paused&&_terminal==null&&epoch==_generation;i++){
        _dirty=false;_lastAttempt=DateTime.now();
        try{
          final s=await api.snapshot(identity,sessionId);
          if(epoch!=_generation||_disposed||_paused||_terminal!=null)return;
          if(!identity.usable){_finish(TerminalReason.expired);return;}
          if(!(_reducer?.apply(s)??false)){_access=false;_set(LinkState.syncing);continue;}
          if(s.ended){_finish(TerminalReason.ended);return;}
          _access=true;_set(_ready?LinkState.realtime:LinkState.httpFallback);
        }on ApiFailure catch(e){
          if(epoch!=_generation||_disposed||_terminal!=null)return;
          if(e.denied||e.status==404){_finish(identity.usable?TerminalReason.denied:TerminalReason.expired);return;}
          _access=false;_set(LinkState.offline);
        }catch(_){
          if(epoch!=_generation||_disposed||_terminal!=null)return;
          _access=false;_set(LinkState.offline);
        }
      }
    }finally{
      _running=false;
      if(_dirty&&!_paused&&_terminal==null&&!_disposed){ // Coalesced requests; avoid unbounded recursion.
        if(epoch!=_generation)unawaited(refresh());
        else _lastAttempt=DateTime.fromMillisecondsSinceEpoch(0);
      }
    }
  }
  bool review(String slideId){
    if(_terminal!=null||!(_reducer?.review(slideId)??false))return false;
    _notify();return true;
  }
  void goLive(){_reducer?.follow();_notify();unawaited(refresh());}
  void _finish(TerminalReason reason){
    if(_terminal!=null)return;
    _terminal=reason;_generation++;_access=false;_paused=true;_dirty=false;
    _timer?.cancel();_dropLink();_reducer=null;identity.clear();_set(LinkState.terminal);
  }
  void leave()=>_finish(TerminalReason.left);
  void dispose(){
    if(_disposed)return;
    _finish(TerminalReason.left);_disposed=true;unawaited(_updates.close());
  }
  Future<T> _authorized<T>(String slideId,Future<T> Function() action)async{
    if(!accessReady||!(snapshot?.allows(slideId)??false))throw const ApiFailure(403,'SLIDE_NOT_AVAILABLE');
    final epoch=_generation;
    try{
      final value=await action();
      if(epoch!=_generation||!accessReady)throw const ApiFailure(503,'SESSION_CHANGED');
      return value;
    }on ApiFailure catch(e){
      if(epoch==_generation&&_terminal==null){
        if(e.denied)_finish(identity.usable?TerminalReason.denied:TerminalReason.expired);
        else if(e.code=='SESSION_ENDED')_finish(TerminalReason.ended);
        else if(e.status==404)unawaited(refresh());
      }
      rethrow;
    }
  }
  Future<Slide> slide(String id)=>_authorized(id,()=>api.slide(identity,sessionId,id));
  Future<AssetBytes> asset(Slide slide,String id){
    if(!slide.assets.contains(id))throw const ApiFailure(403,'ASSET_NOT_AVAILABLE');
    return _authorized(slide.id,()=>api.asset(identity,sessionId,id));
  }
  Future<Note> note(String slideId)=>_authorized(slideId,()=>api.note(identity,sessionId,slideId));
  Future<Note> saveNote(String slideId,NoteWrite write)=>_authorized(slideId,()=>api.saveNote(identity,sessionId,slideId,write));
}
