import 'dart:async';
import '../domain/models.dart';
import '../infrastructure/api.dart';

enum HostState {loading,ready,offline,paused,denied,ended}
/// Server receipts establish only a sequence floor. Presenter content is
/// always fetched from an authorized snapshot + matching private presenter DTO.
class HostController {
  final PresentFlowApi api;
  final Identity identity;
  final String sessionId;
  final _changes=StreamController<void>.broadcast(sync:true);
  Timer? _timer;
  Future<void>? _refreshing;
  bool _disposed=false,_paused=true,_busy=false;
  int _generation=0,_floor=0;
  HostState _state=HostState.loading;
  Presenter? _presenter;
  HostCommand? _pending;
  String _error='';
  HostController(this.api,this.identity,this.sessionId);
  Stream<void> get changes=>_changes.stream;
  HostState get state=>_state;
  Presenter? get presenter=>_presenter;
  HostCommand? get pending=>_pending;
  String get error=>_error;
  bool get busy=>_busy;
  bool get terminal=>_state==HostState.ended||_state==HostState.denied;
  bool get canCommand=>!_disposed&&!_paused&&!_busy&&_pending==null&&_state==HostState.ready&&_presenter!=null;
  void _notify(){if(!_disposed)_changes.add(null);}
  void _finish(HostState state){
    _generation++;_timer?.cancel();_presenter=null;_pending=null;_state=state;_error='';_notify();
  }
  void resume(){
    if(_disposed||terminal||!_paused)return;
    if(!identity.usable){_finish(HostState.denied);return;}
    _paused=false;_generation++;_state=HostState.loading;_notify();
    _timer=Timer.periodic(const Duration(seconds:4),(_)=>unawaited(refresh()));
    unawaited(refresh());
  }
  void pause(){
    if(_disposed||terminal||_paused)return;
    _paused=true;_generation++;_timer?.cancel();_state=HostState.paused;_notify();
  }
  Future<void> refresh(){
    if(_disposed||terminal||_paused)return Future.value();
    final active=_refreshing;
    if(active!=null)return active;
    final epoch=_generation;
    final future=_fetch(epoch);
    _refreshing=future;
    return future.whenComplete((){
      if(identical(_refreshing,future))_refreshing=null;
      if(epoch!=_generation&&!_paused&&!terminal&&!_disposed)unawaited(refresh());
    });
  }
  bool _valid(int epoch)=>!_disposed&&!_paused&&!terminal&&epoch==_generation;
  Future<void> _fetch(int epoch)async{
    try{
      for(var i=0;i<3&&_valid(epoch);i++){
        final snap=await api.snapshot(identity,sessionId);
        if(!_valid(epoch))return;
        if(snap.seq<_floor)continue;
        if(snap.ended){_finish(HostState.ended);return;}
        final p=await api.presenter(identity,sessionId);
        if(!_valid(epoch))return;
        if(p.seq!=snap.seq||p.current.id!=snap.current?.id||p.seq<_floor)continue;
        _floor=p.seq;_presenter=p;_state=HostState.ready;_notify();return;
      }
      if(_valid(epoch)){_state=HostState.offline;_notify();}
    }on ApiFailure catch(e){
      if(!_valid(epoch))return;
      if(e.status==401){identity.clear();_finish(HostState.denied);}
      else if(e.status==403||e.status==404){_finish(HostState.denied);}
      else if(e.code=='SESSION_ENDED'){_finish(HostState.ended);}
      else{_state=HostState.offline;_notify();}
    }catch(_){if(_valid(epoch)){_state=HostState.offline;_notify();}}
  }
  Future<void> move(Move move,{String? target})async{
    if(!canCommand)return;
    await _execute(HostCommand.move(_presenter!.seq,move,target:target));
  }
  Future<void> end()async{
    if(!canCommand)return;
    await _execute(HostCommand.end(_presenter!.seq));
  }
  Future<void> retry()async{
    final command=_pending;
    if(command!=null&&!_paused&&!terminal&&!_disposed&&!_busy)await _execute(command);
  }
  Future<void> _execute(HostCommand command)async{
    if(_busy||_disposed||terminal||_paused)return;
    _busy=true;_pending=command;_error='';_notify();
    try{
      if(command.move==null){
        final s=await api.end(identity,sessionId,command);
        if(_disposed||terminal)return;
        _floor=s.seq>_floor?s.seq:_floor;_finish(HostState.ended);return;
      }
      final r=await api.move(identity,sessionId,command);
      if(_disposed||terminal)return;
      if(r.seq>_floor)_floor=r.seq;
      _pending=null;
      if(!_paused){_state=HostState.loading;_notify();if(_refreshing!=null)await _refreshing;await refresh();}
    }on ApiFailure catch(e){
      if(_disposed||terminal)return;
      if(e.status==401){identity.clear();_finish(HostState.denied);}
      else if(e.status==403||e.status==404){_pending=null;_error=e.code;await refresh();}
      else if(e.code=='SESSION_ENDED'){_finish(HostState.ended);}
      else if(e.status>=400&&e.status<500){_pending=null;_error=e.code;await refresh();}
      else{_error='COMMAND_UNCONFIRMED';if(!_paused)_state=HostState.offline;}
    }catch(_){
      if(!_disposed&&!terminal){_error='COMMAND_UNCONFIRMED';if(!_paused)_state=HostState.offline;}
    }finally{_busy=false;_notify();}
  }
  void dispose(){
    if(_disposed)return;
    _disposed=true;_generation++;_timer?.cancel();_presenter=null;_pending=null;
    unawaited(_changes.close());
  }
}
