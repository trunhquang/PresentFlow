import 'dart:async';
import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';
import '../domain/models.dart';
import '../infrastructure/api.dart';
import '../application/host.dart';
import 'common.dart';
import 'authoring.dart';

class _Invite {
  final String code;final DateTime expiresAt;
  _Invite(SessionStart start):code=start.code,expiresAt=start.expiresAt;
}
class TeacherHome extends StatefulWidget{
  final PresentFlowApi api;final Identity identity;final VoidCallback logout;
  final bool enableAuthoring;
  const TeacherHome({super.key,required this.api,required this.identity,required this.logout,this.enableAuthoring=false});
  @override State<TeacherHome> createState()=>_TeacherHomeState();
}
class _TeacherHomeState extends State<TeacherHome> with WidgetsBindingObserver{
  final _name=TextEditingController();
  Workspace? _data;
  String? _room,_revision;
  bool _busy=false,_rooms=false,_loading=true,_presenting=false;
  String _error='';
  int _epoch=0;
  final _invites=<String,_Invite>{};
  @override void initState(){super.initState();WidgetsBinding.instance.addObserver(this);_reload();}
  @override void dispose(){WidgetsBinding.instance.removeObserver(this);_epoch++;_name.dispose();_invites.clear();super.dispose();}
  @override void didChangeAppLifecycleState(AppLifecycleState state){
    if(state==AppLifecycleState.resumed&&!_presenting&&!_busy){unawaited(_reload());}
  }
  Future<void> _reload({String? prefer})async{
    final epoch=++_epoch;
    setState((){_loading=true;_error='';});
    try{
      final w=await widget.api.workspace(widget.identity);
      if(!mounted||epoch!=_epoch)return;
      final candidate=prefer??_room;
      setState((){
        _data=w;
        _room=w.rooms.any((r)=>r.id==candidate)?candidate:(w.rooms.isEmpty?null:w.rooms.first.id);
        if(!w.revisions.any((r)=>r.roomId==_room&&r.id==_revision))_revision=null;
        _invites.removeWhere((id,_)=>!w.sessions.any((s)=>s.id==id));
      });
    }catch(e){
      if(!mounted||epoch!=_epoch)return;
      setState(()=>_error=message(e));
      if(!widget.identity.usable||e is ApiFailure&&e.status==401){widget.logout();return;}
      if(e is ApiFailure&&[403,404].contains(e.status))setState((){_data=null;_invites.clear();});
    }finally{if(mounted&&epoch==_epoch)setState(()=>_loading=false);}
  }
  Future<void> _create()async{
    final name=_name.text.trim();
    if(_busy||_loading||name.isEmpty)return;
    setState((){_busy=true;_error='';});
    try{
      final room=await widget.api.createRoom(widget.identity,name);
      if(!mounted)return;
      _name.clear();await _reload(prefer:room.id);
    }catch(e){if(mounted)setState(()=>_error='${message(e)} Tải lại danh sách trước khi tạo lại nếu chưa rõ kết quả.');}
    finally{if(mounted)setState(()=>_busy=false);}
  }
  Future<void> _start()async{
    final room=_room,revision=_revision;
    if(_busy||_loading||room==null||revision==null)return;
    final title=_data!.revisions.firstWhere((r)=>r.id==revision).title;
    setState((){_busy=true;_error='';});
    try{
      final start=await widget.api.start(widget.identity,room,revision);
      if(!mounted)return;
      _invites[start.snapshot.sessionId]=_Invite(start);
      setState(()=>_busy=false);
      await _open(start.snapshot.sessionId,title);
    }catch(e){if(mounted)setState(()=>_error='${message(e)} Tải lại danh sách phiên trước khi bắt đầu lại.');}
    finally{if(mounted)setState(()=>_busy=false);}
  }
  Future<void> _open(String id,String title)async{
    if(_presenting)return;
    _presenting=true;
    await Navigator.of(context).push(MaterialPageRoute<void>(builder:(_)=>_HostPage(
      api:widget.api,identity:widget.identity,sessionId:id,title:title,invite:_invites[id])));
    _presenting=false;
    if(mounted){
      if(!widget.identity.usable){widget.logout();return;}
      await _reload();
    }
  }
  Future<void> _author(Room room)async{
    if(_presenting||_busy||_loading)return;
    _presenting=true;
    await Navigator.of(context).push(MaterialPageRoute<void>(builder:(_)=>AuthoringCatalog(api:widget.api,identity:widget.identity,room:room)));
    _presenting=false;
    if(mounted){if(!widget.identity.usable){widget.logout();return;}await _reload(prefer:room.id);}
  }
  @override Widget build(BuildContext context){
    final w=_data,room=_room;
    final revisions=w?.revisions.where((r)=>r.roomId==room).toList()??<Revision>[];
    final sessions=w?.sessions.where((s)=>s.roomId==room).toList()??<ActiveSession>[];
    final enabled=!_busy&&!_loading&&_error.isEmpty;
    return Scaffold(
      appBar:AppBar(title:const Text('PresentFlow'),actions:[IconButton(tooltip:'Đăng xuất',onPressed:_busy?null:widget.logout,icon:const Icon(Icons.logout))]),
      bottomNavigationBar:NavigationBar(selectedIndex:_rooms?1:0,onDestinationSelected:(i)=>setState(()=>_rooms=i==1),destinations:const [
        NavigationDestination(icon:Icon(Icons.dashboard_outlined),label:'Tổng quan'),NavigationDestination(icon:Icon(Icons.meeting_room_outlined),label:'Phòng')]),
      body:SafeArea(child:boundedScroll([
        const Tag('FOCUS PRESENTATION · NGƯỜI TRÌNH BÀY'),heading(_rooms?'Phòng':'Không gian trình chiếu'),
        muted('Chọn phòng và bài trình chiếu đã duyệt để bắt đầu phiên.'),
        OutlinedButton.icon(onPressed:_busy||_loading?null:()=>_reload(),icon:const Icon(Icons.refresh),label:const Text('Tải lại danh sách')),
        if(_loading)const LinearProgressIndicator(),
        if(_error.isNotEmpty)notice(_error,error:true),
        if(w!=null)...[
          if(w.limited)notice('Danh sách giới hạn các mục gần nhất.'),
          if(!_rooms)Panel(children:[heading('Tổng quan'),Wrap(spacing:16,runSpacing:12,children:[
            _stat('Phòng',w.rooms.length),_stat('Bản đã duyệt',w.revisions.length),_stat('Phiên đang mở',w.sessions.length)])]),
          Panel(children:[heading('Phòng'),
            TextField(key:const ValueKey('room-name'),controller:_name,enabled:enabled,maxLength:120,decoration:const InputDecoration(labelText:'Tên phòng mới',hintText:'Ví dụ: Workshop sản phẩm')),
            FilledButton(onPressed:enabled?_create:null,child:const Text('Tạo phòng')),
            if(w.rooms.isEmpty)muted('Chưa có phòng được cấp quyền.'),
            for(final r in w.rooms)OutlinedButton(
              key:ValueKey('room-${r.id}'),style:r.id==room?OutlinedButton.styleFrom(backgroundColor:const Color(0xFFE9EFFF)):null,
              onPressed:enabled?()=>setState((){_room=r.id;_revision=null;}):null,child:Text(r.name))]),
          if(room!=null)Panel(children:[heading('Bài trình chiếu đã duyệt'),
            if(widget.enableAuthoring)FilledButton(key:const ValueKey('open-authoring'),onPressed:enabled?()=>_author(w.rooms.firstWhere((r)=>r.id==room)):null,child:const Text('Soạn slide')),
            if(revisions.isEmpty)muted('Chưa có bản bài trình chiếu đã duyệt. Tạo/import và phê duyệt thuộc Feature 002.'),
            for(final r in revisions)OutlinedButton(key:ValueKey('revision-${r.id}'),
              style:_revision==r.id?OutlinedButton.styleFrom(backgroundColor:const Color(0xFFE9EFFF)):null,
              onPressed:enabled?()=>setState(()=>_revision=r.id):null,child:Text('${r.title} — v${r.version}')),
            FilledButton(onPressed:enabled&&_revision!=null?_start:null,child:const Text('Bắt đầu trình chiếu'))]),
          if(room!=null)Panel(children:[heading('Phiên đang hoạt động'),
            if(sessions.isEmpty)muted('Chưa có phiên đang mở trong phòng này.'),
            for(final s in sessions)...[Text(s.title,style:const TextStyle(fontWeight:FontWeight.w600)),OutlinedButton(key:ValueKey('resume-${s.id}'),onPressed:enabled?()=>_open(s.id,s.title):null,child:const Text('Tiếp tục phiên'))]]),
        ],
      ])));
  }
  Widget _stat(String label,int n)=>Column(crossAxisAlignment:CrossAxisAlignment.start,children:[Text('$n',style:const TextStyle(fontSize:28,fontWeight:FontWeight.w700,color:pfBlue)),muted(label)]);
}

class _HostPage extends StatefulWidget{
  final PresentFlowApi api;final Identity identity;final String sessionId,title;final _Invite? invite;
  const _HostPage({required this.api,required this.identity,required this.sessionId,required this.title,this.invite});
  @override State<_HostPage> createState()=>_HostPageState();
}
class _HostPageState extends State<_HostPage> with WidgetsBindingObserver{
  late final HostController _host;
  late final StreamSubscription<void> _sub;
  bool _invite=false,_leaving=false;
  @override void initState(){
    super.initState();WidgetsBinding.instance.addObserver(this);
    _host=HostController(widget.api,widget.identity,widget.sessionId);
    _sub=_host.changes.listen((_){if(mounted)setState((){});});
    _host.resume();
  }
  @override void dispose(){WidgetsBinding.instance.removeObserver(this);unawaited(_sub.cancel());_host.dispose();super.dispose();}
  @override void didChangeAppLifecycleState(AppLifecycleState state){
    if(state==AppLifecycleState.resumed)_host.resume();else if(state==AppLifecycleState.paused||state==AppLifecycleState.hidden||state==AppLifecycleState.detached)_host.pause();
  }
  Future<void> _back()async{
    if(_leaving)return;
    if(_host.busy||_host.pending!=null){
      final ok=await confirm(context,'Lệnh chưa được xác nhận','Quay lại phòng sẽ bỏ khả năng thử lại đúng lệnh. Phiên trên máy chủ có thể vẫn hoạt động.','Quay lại phòng');
      if(!ok||!mounted)return;
    }
    if(!mounted)return;
    setState(()=>_leaving=true);
    WidgetsBinding.instance.addPostFrameCallback((_){if(mounted)Navigator.of(context).pop();});
  }
  Future<void> _end()async{
    if(await confirm(context,'Kết thúc phiên trình chiếu?','Người tham gia sẽ không thể tiếp tục truy cập tài liệu hoặc lưu ghi chú. Không thể hoàn tác.','Xác nhận kết thúc')&&mounted)await _host.end();
  }
  Future<void> _copy()async{
    final code=widget.invite?.code;if(code==null)return;
    try{await Clipboard.setData(ClipboardData(text:code));if(mounted)ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content:Text('Đã sao chép mã.')));}
    catch(_){if(mounted)ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content:Text('Không thể sao chép tự động. Hãy chọn mã thủ công.')));}
  }
  Future<AssetBytes> _asset(String id)=>widget.api.asset(widget.identity,widget.sessionId,id);
  @override Widget build(BuildContext context){
    final p=_host.presenter;
    final state=_host.state,enabled=_host.canCommand;
    final label=switch(state){HostState.ready=>'Đang trình chiếu',HostState.loading=>'Đang đồng bộ',HostState.offline=>'Mất đồng bộ — bản gần nhất',HostState.paused=>'Đã tạm dừng',HostState.ended=>'Phiên đã kết thúc',HostState.denied=>'Không có quyền truy cập'};
    final index=p==null?-1:p.outline.indexWhere((s)=>s.id==p.current.id);
    return PopScope(canPop:_leaving,onPopInvokedWithResult:(didPop,result){if(!didPop)unawaited(_back());},child:Scaffold(
      appBar:AppBar(leading:IconButton(tooltip:'Quay lại phòng',onPressed:_back,icon:const Icon(Icons.arrow_back)),title:const Text('Presenter')),
      body:SafeArea(child:boundedScroll([
        heading(widget.title),Tag(label,color:state==HostState.ready?pfSuccess:pfWarning),
        if(_host.terminal)...[Panel(children:[heading(label),muted('Nội dung riêng đã được loại khỏi màn hình.'),FilledButton(onPressed:_back,child:const Text('Về phòng'))])]
        else...[
          Wrap(spacing:8,runSpacing:8,children:[
            OutlinedButton(onPressed:()=>setState(()=>_invite=!_invite),child:const Text('Mời tham gia')),
            OutlinedButton(onPressed:_host.refresh,child:const Text('Đồng bộ lại')),
            OutlinedButton(style:OutlinedButton.styleFrom(foregroundColor:pfError),onPressed:enabled?_end:null,child:const Text('Kết thúc phiên'))]),
          if(_invite)Panel(children:[heading('Mã tham gia'),
            if(widget.invite==null)muted('Mã chỉ được cung cấp khi bắt đầu phiên. Chưa hỗ trợ cấp lại mã.')
            else if(!DateTime.now().isBefore(widget.invite!.expiresAt))notice('Mã đã hết hạn.')
            else...[SelectableText(widget.invite!.code,key:const ValueKey('host-join-code'),style:const TextStyle(fontSize:26,letterSpacing:2,fontWeight:FontWeight.w700,color:pfBlue)),
              muted('Có hiệu lực đến ${widget.invite!.expiresAt.toLocal()}.'),OutlinedButton.icon(onPressed:_copy,icon:const Icon(Icons.copy),label:const Text('Sao chép mã'))],
            muted('Người tham gia nhập mã ở màn hình tham gia. QR và máy chiếu riêng thuộc Feature 004.')]),
          if(_host.error.isNotEmpty)notice(codeMessage(_host.error)),
          if(_host.pending!=null&&!_host.busy)FilledButton(onPressed:_host.retry,child:const Text('Thử lại lệnh')),
          if(_host.busy||state==HostState.loading)const LinearProgressIndicator(),
          if(p==null)muted('Chưa nhận được nội dung phiên.')
          else...[
            Text('Sequence ${p.seq}',key:const ValueKey('host-sequence'),style:const TextStyle(color:pfMuted)),
            Stage(key:ValueKey('host-current-${p.current.id}'),slide:p.current,ordinal:p.outline[index].ordinal,load:state==HostState.ready?_asset:null),
            Wrap(alignment:WrapAlignment.spaceBetween,crossAxisAlignment:WrapCrossAlignment.center,spacing:8,runSpacing:8,children:[
              OutlinedButton(onPressed:enabled&&index>0?()=>_host.move(Move.previous):null,child:const Text('‹ Trước')),
              Text('Slide ${index+1} / ${p.outline.length}'),
              FilledButton(onPressed:enabled&&index<p.outline.length-1?()=>_host.move(Move.next):null,child:const Text('Tiếp ›'))]),
            Panel(children:[heading('Ghi chú người trình bày'),const Tag('Riêng tư'),Text(p.speakerNotes.isEmpty?'Chưa có ghi chú.':p.speakerNotes,key:const ValueKey('speaker-notes'))]),
            Panel(children:[heading('Slide tiếp theo'),const Tag('Riêng tư'),if(p.next!=null)Stage(slide:p.next!,compact:true)else muted('Hết bài trình chiếu.')]),
            Panel(children:[heading('Dàn ý'),for(final s in p.outline)OutlinedButton(key:ValueKey('jump-${s.id}'),onPressed:enabled&&s.id!=p.current.id?()=>_host.move(Move.jump,target:s.id):null,child:Text('${s.ordinal}. ${s.title}'))]),
            if(p.current.assets.length>1)Panel(children:[heading('Tài nguyên slide'),for(final id in p.current.assets.skip(1))ExpansionTile(
              key:ValueKey('host-material-$id'),title:Text('Tài nguyên ${p.current.assets.indexOf(id)+1}'),
              children:[if(state==HostState.ready)AssetView(key:ValueKey(id),load:()=>_asset(id))])]),
            muted('Quiz, câu hỏi và phản hồi sẽ được kết nối ở các feature tương ứng.'),
          ]
        ]
      ]))));
  }
}
