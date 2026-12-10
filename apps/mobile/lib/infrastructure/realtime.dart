import 'package:socket_io_client/socket_io_client.dart' as io;
import '../domain/models.dart';
import '../domain/release.dart';
import 'api.dart';

abstract interface class RealtimeLink {
  void connect();
  void dispose();
}
typedef LinkFactory=RealtimeLink Function(Identity identity,String sessionId,void Function() ready,void Function(Hint) hint,void Function() lost);

class SocketLink implements RealtimeLink {
  final io.Socket _socket;
  bool _closed=false;
  SocketLink(String origin,Identity identity,String sessionId,void Function() ready,void Function(Hint) hint,void Function() lost,{bool allowDevelopmentHttp=false}):
    _socket=io.io(trustedOrigin(origin,allowDevelopmentHttp:allowDevelopmentHttp).toString(),
      io.OptionBuilder().setTransports(['websocket']).disableAutoConnect()
        .enableForceNew().disableMultiplex().disableReconnection()
        .setTimeout(5000).setAuth({'token':identity.bearer,'sessionId':uuid(sessionId)}).build()){
    _socket.on('session.ready',(raw){
      if(_closed)return;
      try{final j=object(raw,['sessionId']);if(uuid(j['sessionId'])==sessionId)ready();}catch(_){/* Ignore malformed hints. */}
    });
    for(final kind in HintKind.values){
      final name=kind==HintKind.changed?'session.changed':'session.ended';
      _socket.on(name,(raw){if(_closed)return;final h=Hint.parse(raw,sessionId,kind);if(h!=null)hint(h);});
    }
    _socket.on('disconnect',(_){if(!_closed)lost();});
    _socket.on('connect_error',(_){if(!_closed)lost();});
  }
  @override
  void connect(){if(!_closed)_socket.connect();}
  @override
  void dispose(){
    if(_closed)return;
    _closed=true;
    // New Manager per membership; no reused cached auth, no client emits.
    _socket.dispose();
  }
}
LinkFactory nativeSocketFactory(String origin,{bool allowDevelopmentHttp=false}){
  final checked=trustedOrigin(origin,allowDevelopmentHttp:allowDevelopmentHttp).toString();
  return (identity,sessionId,ready,hint,lost)=>SocketLink(checked,identity,sessionId,ready,hint,lost,allowDevelopmentHttp:allowDevelopmentHttp);
}
