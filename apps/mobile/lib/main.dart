import 'package:material_ui/material_ui.dart';
import 'domain/models.dart';
import 'application/participant.dart';
import 'infrastructure/api.dart';
import 'infrastructure/realtime.dart';
import 'presentation/common.dart';
import 'presentation/teacher.dart';
import 'presentation/participant.dart';

void main()=>runApp(const PresentFlowApp());
/// Origin comes from trusted build configuration, never a join link or token.
/// Tests can inject deterministic adapters without a production auth bypass.
class PresentFlowApp extends StatelessWidget{
  final PresentFlowApi? api;
  final LinkFactory? links;
  final String? testFontFamily;
  final bool enableAuthoring;
  const PresentFlowApp({super.key,this.api,this.links,this.testFontFamily,this.enableAuthoring=const bool.fromEnvironment('PF_NATIVE_AUTHORING_ENABLED')});
  @override Widget build(BuildContext context)=>MaterialApp(
    title:'PresentFlow',debugShowCheckedModeBanner:false,
    theme:ThemeData(useMaterial3:true,fontFamily:testFontFamily,colorScheme:ColorScheme.fromSeed(seedColor:pfBlue).copyWith(primary:pfBlue,surface:Colors.white),scaffoldBackgroundColor:pfCanvas,
      appBarTheme:const AppBarTheme(backgroundColor:Colors.white,foregroundColor:pfInk),
      inputDecorationTheme:InputDecorationTheme(border:OutlineInputBorder(borderRadius:BorderRadius.circular(8)),filled:true,fillColor:Colors.white),
      filledButtonTheme:FilledButtonThemeData(style:FilledButton.styleFrom(minimumSize:const Size(44,48))),
      outlinedButtonTheme:OutlinedButtonThemeData(style:OutlinedButton.styleFrom(minimumSize:const Size(44,48))),
      textButtonTheme:TextButtonThemeData(style:TextButton.styleFrom(minimumSize:const Size(44,48)))),
    home:_Entry(api:api,links:links,enableAuthoring:enableAuthoring));
}
class _Entry extends StatefulWidget{
  final PresentFlowApi? api;final LinkFactory? links;
  final bool enableAuthoring;
  const _Entry({this.api,this.links,required this.enableAuthoring});
  @override State<_Entry> createState()=>_EntryState();
}
class _EntryState extends State<_Entry>{
  PresentFlowApi? _api;
  LinkFactory? _links;
  final _token=TextEditingController(),_code=TextEditingController(),_name=TextEditingController();
  Identity? _teacher;
  GuestJoin? _guest;
  TerminalReason? _terminal;
  bool _join=false,_busy=false;
  String _error='';
  @override void initState(){
    super.initState();
    if(widget.api!=null&&widget.links!=null){_api=widget.api;_links=widget.links;return;}
    const origin=String.fromEnvironment('PF_API_ORIGIN');
    const socket=String.fromEnvironment('PF_SOCKET_ORIGIN');
    const dev=!bool.fromEnvironment('dart.vm.product')&&bool.fromEnvironment('PF_ALLOW_DEV_HTTP');
    if(origin.isEmpty)return;
    try{
      _api=PresentFlowApi(origin,allowDevelopmentHttp:dev);
      _links=nativeSocketFactory(socket.isEmpty?origin:socket,allowDevelopmentHttp:dev);
    }catch(_){_api?.close();_api=null;_links=null;}
  }
  @override void dispose(){
    _teacher?.clear();_guest?.identity.clear();_token.dispose();_code.dispose();_name.dispose();
    if(widget.api==null)_api?.close();super.dispose();
  }
  void _reset(){
    _teacher?.clear();_guest?.identity.clear();
    _token.clear();_code.clear();_name.clear();
    setState((){_teacher=null;_guest=null;_terminal=null;_error='';_busy=false;});
  }
  Future<void> _submit()async{
    final api=_api;
    if(api==null||_busy)return;
    if(_join?(_code.text.trim().isEmpty||_name.text.trim().isEmpty):_token.text.trim().isEmpty){setState(()=>_error='Vui lòng nhập đầy đủ thông tin.');return;}
    setState((){_busy=true;_error='';});
    try{
      if(_join){
        final j=await api.join(_code.text,_name.text);
        if(!mounted){j.identity.clear();return;}
        _code.clear();_name.clear();setState(()=>_guest=j);
      }else{
        final i=await api.authenticateTeacher(_token.text.trim());
        if(!mounted){i.clear();return;}
        _token.clear();setState(()=>_teacher=i);
      }
    }catch(e){if(mounted)setState(()=>_error=_join&&e is ApiFailure&&e.status==404?'Mã không hợp lệ, hết hạn hoặc phiên đã kết thúc.':message(e));}
    finally{if(mounted)setState(()=>_busy=false);}
  }
  @override Widget build(BuildContext context){
    if(_teacher!=null)return TeacherHome(api:_api!,identity:_teacher!,logout:_reset,enableAuthoring:widget.enableAuthoring);
    if(_guest!=null)return ParticipantPage(key:ValueKey(_guest!.identity.subjectId),api:_api!,join:_guest!,links:_links!,exit:_reset,onTerminal:(reason){
      _guest?.identity.clear();setState((){_guest=null;_terminal=reason;});
    });
    if(_terminal!=null)return Scaffold(appBar:AppBar(title:const Text('PresentFlow')),body:SafeArea(child:boundedScroll([
      Panel(children:[heading(switch(_terminal!){TerminalReason.ended=>'Phiên trình chiếu đã kết thúc',TerminalReason.denied=>'Không còn quyền truy cập phiên',TerminalReason.expired=>'Quyền tham gia đã hết hạn',TerminalReason.left=>'Đã rời phiên'}),
        muted('Nội dung slide và bản nháp chưa lưu đã được loại khỏi giao diện.'),FilledButton(onPressed:_reset,child:const Text('Tham gia phiên khác'))])
    ])));
    return Scaffold(appBar:AppBar(title:const Text('PresentFlow')),body:SafeArea(child:boundedScroll([
      const Tag('FOCUS PRESENTATION'),
      heading(_join?'Tham gia phiên':'Không gian trình chiếu'),
      muted(_join?'Nhập mã do người trình bày cung cấp. Bạn sẽ vào đúng slide hiện tại.':'Kết nối tài khoản người trình bày đã được cấp quyền.'),
      if(_api==null||_links==null)Panel(children:[heading('Chưa cấu hình máy chủ'),const Text('Cần cấu hình PF_API_ORIGIN khi build ứng dụng.',key:ValueKey('session-unavailable')),muted('Không sử dụng dữ liệu mô phỏng hoặc tạo phiên giả.')])
      else Panel(children:[
        if(_join)...[
          TextField(key:const ValueKey('join-code'),controller:_code,enabled:!_busy,textCapitalization:TextCapitalization.characters,autocorrect:false,enableSuggestions:false,maxLength:12,decoration:const InputDecoration(labelText:'Mã tham gia')),
          TextField(key:const ValueKey('display-name'),controller:_name,enabled:!_busy,maxLength:120,decoration:const InputDecoration(labelText:'Tên hiển thị')),
        ]else...[
          TextField(key:const ValueKey('access-token'),controller:_token,enabled:!_busy,obscureText:true,autocorrect:false,enableSuggestions:false,decoration:const InputDecoration(labelText:'Access token OIDC')),
          muted('Kết nối tạm thời bằng token OIDC thật. Đăng nhập qua nhà cung cấp danh tính sẽ được tích hợp sau.')],
        if(_busy)const LinearProgressIndicator(),
        FilledButton(onPressed:_busy?null:_submit,child:Text(_join?'Tham gia phiên':'Kết nối người trình bày')),
        if(_error.isNotEmpty)notice(_error,error:true),
        muted('Thông tin xác thực chỉ giữ trong bộ nhớ. Thoát hoặc khởi động lại cần xác thực lại.')]),
      OutlinedButton(onPressed:_busy?null:(){_token.clear();_code.clear();_name.clear();setState((){_join=!_join;_error='';});},child:Text(_join?'Tôi là người trình bày':'Tôi là người tham gia — Vào phiên')),
    ])));
  }
}
