import 'dart:async';
import 'package:material_ui/material_ui.dart';
import '../domain/models.dart';
import '../domain/authoring.dart';
import '../domain/pptx_import.dart';
import 'pptx_review.dart';
import '../infrastructure/api.dart';
import 'common.dart';

String authoringMessage(Object e){
  if(e is ApiFailure){
    switch(e.code){
      case 'STALE_DRAFT':return 'Xung đột phiên bản. Kiểm tra bản máy chủ.';
      case 'REVISION_APPROVED':return 'Revision đã được duyệt ở nơi khác.';
      case 'DRAFT_UNSUPPORTED_ASSETS':case 'CLONE_UNSUPPORTED_ASSETS':return 'Chưa hỗ trợ thao tác trên revision có tài nguyên.';
      case 'INVALID_TRANSITION':return 'Cần lưu nội dung hợp lệ trước khi duyệt.';
      case 'VERSION_EXHAUSTED':return 'Đã đạt giới hạn phiên bản.';
      case 'IMPORT_PENDING':return 'Còn bản import chờ review. Mở Nhập PPTX để áp dụng hoặc hủy.';
      case 'PAYLOAD_TOO_LARGE':return 'Nội dung vượt giới hạn request.';
    }
  }
  return message(e);
}
bool _denied(Object e)=>e is ApiFailure&&[401,403,404].contains(e.status);
bool _uncertain(Object e)=>e is! ApiFailure||e.status>=500;
String _template(String value)=>switch(value){'title'=>'Tiêu đề','quiz'=>'Quiz placeholder',_=>'Nội dung'};
class AuthoringCatalog extends StatefulWidget{
  final PresentFlowApi api;
  final Identity identity;
  final Room room;
  const AuthoringCatalog({super.key,required this.api,required this.identity,required this.room});
  @override State<AuthoringCatalog> createState()=>_CatalogState();
}
class _CatalogState extends State<AuthoringCatalog>{
  final _title=TextEditingController();
  List<DraftSummary> _items=[];
  String? _cursor;
  bool _busy=false,_ready=false,_blocked=false;
  String _error='';
  Timer? _expiry;
  @override void initState(){super.initState();_expiry=Timer(widget.identity.expiresAt.difference(DateTime.now()),(){if(mounted){widget.identity.clear();setState((){_items=[];_ready=false;_blocked=true;_error='Phiên xác thực hết hạn.';});_title.clear();}});unawaited(_load());}
  @override void dispose(){_expiry?.cancel();_title.dispose();super.dispose();}
  void _failure(Object e,{bool creation=false}){
    if(e is ApiFailure&&e.status==401)widget.identity.clear();
    setState((){
      _error=authoringMessage(e)+(creation&&_uncertain(e)?' Tải lại danh sách trước khi tạo lại.':'');
      if(_denied(e)||!widget.identity.usable){_items=[];_cursor=null;_ready=false;_blocked=true;_title.clear();}
      else if(creation)_ready=false;
    });
  }
  Future<void> _load({String? cursor})async{
    if(_busy||_blocked)return;
    setState((){_busy=true;_error='';});
    try{
      final p=await widget.api.draftPage(widget.identity,widget.room.id,cursor:cursor);
      if(!mounted||!widget.identity.usable||_blocked)return;
      setState((){_items=cursor==null?p.revisions:[..._items,...p.revisions.where((r)=>!_items.any((x)=>x.id==r.id))];_cursor=p.cursor;_ready=true;});
    }catch(e){if(mounted)_failure(e);}
    finally{if(mounted)setState(()=>_busy=false);}
  }
  Future<void> _open({String? id})async{
    if(_busy||!_ready||_blocked||!widget.identity.usable||id==null&&!draftTitleValid(_title.text))return;
    setState((){_busy=true;_error='';});
    var returned=false;
    try{
      final d=id==null?await widget.api.createDraft(widget.identity,widget.room.id,_title.text):await widget.api.draft(widget.identity,widget.room.id,id);
      if(!mounted||!widget.identity.usable||_blocked)return;
      if(id==null)_title.clear();
      await Navigator.of(context).push(MaterialPageRoute<void>(builder:(_)=>DraftEditor(api:widget.api,identity:widget.identity,initial:d)));
      returned=true;
    }catch(e){if(mounted)_failure(e,creation:id==null);}
    finally{if(mounted)setState(()=>_busy=false);}
    if(returned&&mounted&&!_blocked&&widget.identity.usable)await _load();
  }
  @override Widget build(BuildContext context)=>PopScope(canPop:!_busy,child:Scaffold(
    appBar:AppBar(title:const Text('Soạn bài trình chiếu'),leading:BackButton(onPressed:_busy?(){}:()=>Navigator.of(context).pop())),
    body:SafeArea(child:boundedScroll([
      if(_blocked||!widget.identity.usable)...[notice('Không thể truy cập danh sách.',error:true)]
      else ...[
        const Tag('FOCUS PRESENTATION'),heading(widget.room.name),
        Panel(children:[heading('Tạo bản nháp'),
          TextField(key:const ValueKey('draft-new-title'),controller:_title,enabled:!_busy,onChanged:(_)=>setState((){}),decoration:const InputDecoration(labelText:'Tên bài trình chiếu mới')),
          muted(pptxEnabled
            ?'Tạo bản nháp để nhập PPTX, dán văn bản hoặc tự soạn slide. AI chưa khả dụng.'
            :'Tạo thủ công hoặc dán văn bản. AI và PPTX chưa khả dụng.'),
          FilledButton(key:const ValueKey('draft-create'),onPressed:_busy||!_ready||!draftTitleValid(_title.text)?null:()=>_open(),child:const Text('Tạo bản nháp'))]),
        Panel(children:[heading('Revision trong phòng'),
          OutlinedButton(onPressed:_busy?null:()=>_load(),child:const Text('Tải lại revision')),
          if(_ready&&_items.isEmpty)muted('Chưa có bản soạn thảo.'),
          for(final d in _items)OutlinedButton(key:ValueKey('draft-open-'+d.id),onPressed:_busy?null:()=>_open(id:d.id),child:Text(d.title+' · R'+d.revision.toString()+' · v'+d.version.toString()+' · '+(d.approved?'Đã duyệt':'Bản nháp')+' · '+d.count.toString()+' slide')),
          if(_cursor!=null)OutlinedButton(onPressed:_busy?null:()=>_load(cursor:_cursor),child:const Text('Tải thêm revision')),
          muted('Bản legacy vẫn nằm trong workspace phòng.')]),
      ],
      if(_busy)const LinearProgressIndicator(),
      if(_error.isNotEmpty)notice(_error,error:true),
    ],key:'authoring-catalog-scroll'))));
}

enum _Phase{ready,saving,checking,paused,manual,conflict,action,denied}
class DraftEditor extends StatefulWidget{
  final PresentFlowApi api;
  final Identity identity;
  final DraftView initial;
  const DraftEditor({super.key,required this.api,required this.identity,required this.initial});
  @override State<DraftEditor> createState()=>_EditorState();
}
class _EditorState extends State<DraftEditor> with WidgetsBindingObserver{
  late DraftEdit _model;
  final _title=TextEditingController(),_slideTitle=TextEditingController(),_body=TextEditingController(),_notes=TextEditingController(),_paste=TextEditingController();
  Timer? _timer,_expiry;
  String? _selected;
  DraftView? _remote;
  _Phase _phase=_Phase.ready;
  String _error='';
  int _tab=0;
  bool _allowPop=false,_background=false,_catalogRequired=false,_dialog=false;
  bool get _busy=>[_Phase.saving,_Phase.checking,_Phase.action].contains(_phase);
  bool get _editable=>!_model.base.meta.approved&&_phase!=_Phase.denied&&_phase!=_Phase.action&&_phase!=_Phase.checking&&!_catalogRequired&&!_dialog&&widget.identity.usable;
  bool get _canSave=>_editable&&_model.dirty&&_model.valid&&!_background&&[_Phase.ready,_Phase.manual].contains(_phase);
  bool get _canApprove=>_editable&&!_model.dirty&&_model.valid&&_phase==_Phase.ready&&_paste.text.trim().isEmpty&&!_background;
  int get _index=>_model.slides.indexWhere((s)=>s.key==_selected);
  EditSlide? get _slide=>_index<0?null:_model.slides[_index];
  @override void initState(){
    super.initState();WidgetsBinding.instance.addObserver(this);
    _model=DraftEdit.open(widget.initial);_syncFields();
    _expiry=Timer(widget.identity.expiresAt.difference(DateTime.now()),(){
      if(mounted){widget.identity.clear();_hide('Phiên xác thực hết hạn.');}
    });
  }
  @override void dispose(){
    WidgetsBinding.instance.removeObserver(this);_timer?.cancel();_expiry?.cancel();
    for(final c in [_title,_slideTitle,_body,_notes,_paste]){c.dispose();}
    super.dispose();
  }
  @override void didChangeAppLifecycleState(AppLifecycleState s){
    if(s==AppLifecycleState.resumed){
      _background=false;
      if(!widget.identity.usable){_hide('Phiên xác thực hết hạn.');return;}
      if(mounted)setState((){});
      _schedule();
    }else if(s==AppLifecycleState.paused||s==AppLifecycleState.hidden||s==AppLifecycleState.detached){
      _background=true;_timer?.cancel();
    }
  }
  void _syncFields(){
    _title.text=_model.title;
    if(!_model.slides.any((s)=>s.key==_selected))_selected=_model.slides.isEmpty?null:_model.slides.first.key;
    _loadSlide();
  }
  void _loadSlide(){
    final s=_slide;
    _slideTitle.text=s?.title??'';_body.text=s?.body??'';_notes.text=s?.notes??'';
  }
  void _select(String key,{bool edit=false}){
    FocusManager.instance.primaryFocus?.unfocus();
    setState((){_selected=key;_loadSlide();if(edit)_tab=1;});
  }
  void _schedule(){
    _timer?.cancel();
    if(_phase==_Phase.ready&&_canSave)_timer=Timer(const Duration(milliseconds:900),()=>unawaited(_save()));
  }
  void _change(DraftEdit next){
    if(!_editable)return;
    setState(()=>_model=next);_schedule();
  }
  void _editSlide({String? title,String? body,String? notes,String? template}){
    final key=_selected;if(key==null)return;
    _change(_model.edit(slides:[for(final s in _model.slides)s.key==key?s.edit(title:title,body:body,notes:notes,template:template):s]));
  }
  void _hide(String error){
    _timer?.cancel();_remote=null;
    setState((){_phase=_Phase.denied;_error=error;});
    for(final c in [_title,_slideTitle,_body,_notes,_paste]){c.clear();}
  }
  void _fail(Object e,{bool catalog=false}){
    if(!mounted||_phase==_Phase.denied)return;
    if(e is ApiFailure&&e.status==401)widget.identity.clear();
    if(_denied(e)||!widget.identity.usable){_hide(authoringMessage(e));return;}
    setState((){
      _catalogRequired=catalog&&_uncertain(e);
      _phase=_Phase.paused;
      _error=authoringMessage(e)+(_catalogRequired?' Quay lại danh sách để kiểm tra kết quả.':_uncertain(e)?' Chưa rõ kết quả lưu. Kiểm tra bản máy chủ trước khi thử lại.':'');
    });
  }
  Future<void> _save()async{
    if(!_canSave||_busy)return;
    _timer?.cancel();final sent=_model;
    setState((){_phase=_Phase.saving;_error='';});
    try{
      final d=await widget.api.saveDraft(widget.identity,sent);
      if(!mounted||_phase==_Phase.denied)return;
      if(!widget.identity.usable){_hide('Phiên xác thực hết hạn.');return;}
      setState((){_model=_model.acknowledge(sent,d);_phase=_Phase.ready;});
      _schedule();
    }catch(e){_fail(e);}
  }
  void _reset(DraftView d){
    FocusManager.instance.primaryFocus?.unfocus();
    _timer?.cancel();
    setState((){_model=DraftEdit.open(d);_selected=null;_syncFields();_remote=null;_phase=_Phase.ready;_error='';_paste.clear();_catalogRequired=false;_tab=0;});
  }
  Future<void> _check()async{
    if(_busy||_catalogRequired||_phase==_Phase.denied)return;
    _timer?.cancel();setState((){_phase=_Phase.checking;_error='';});
    try{
      final m=_model.base.meta,d=await widget.api.draft(widget.identity,m.roomId,m.id);
      if(!mounted||_phase==_Phase.denied)return;
      if(!widget.identity.usable){_hide('Phiên xác thực hết hạn.');return;}
      if(!m.same(d.meta)||d.meta.version<m.version)invalid();
      if(_model.dirty&&(d.meta.version!=m.version||d.meta.approved!=m.approved)){
        setState((){_remote=d;_phase=_Phase.conflict;_error='Xung đột phiên bản. Không tự ghi đè.';});
      }else if(_model.dirty){setState((){_remote=null;_phase=_Phase.manual;_error='Đã kiểm tra phiên bản. Bấm Lưu nháp để thử lại.';});}
      else{final pendingPaste=_paste.text;_reset(d);if(pendingPaste.isNotEmpty)setState(()=>_paste.text=pendingPaste);}
    }catch(e){_fail(e);}
  }
  Future<bool> _ask(String title,String detail,String action)async{
    if(_dialog||_busy)return false;
    _timer?.cancel();FocusManager.instance.primaryFocus?.unfocus();
    setState(()=>_dialog=true);
    final yes=await showDialog<bool>(context:context,builder:(c)=>AlertDialog(
      scrollable:true,title:Text(title),content:Text(detail),actions:[
        TextButton(onPressed:()=>Navigator.pop(c,false),child:const Text('Hủy')),
        FilledButton(onPressed:()=>Navigator.pop(c,true),child:Text(action))
      ]))??false;
    if(!mounted)return false;
    setState(()=>_dialog=false);
    _schedule();return yes;
  }
  Future<void> _chooseRemote()async{
    final d=_remote;if(d==null)return;
    if(await _ask('Dùng bản máy chủ?','Bỏ toàn bộ thay đổi local chưa lưu.','Dùng bản máy chủ')&&mounted&&_phase==_Phase.conflict)_reset(d);
  }
  Future<void> _keepLocal()async{
    final d=_remote;if(d==null||d.meta.approved)return;
    if(!await _ask('Giữ nội dung local?','Lưu sau khi chọn có thể thay thế thay đổi mới trên máy chủ. Không tự ghi đè.','Giữ nội dung local')||!mounted||_phase!=_Phase.conflict)return;
    try{setState((){_model=_model.rebase(d);_remote=null;_phase=_Phase.manual;_error='Kiểm tra nội dung rồi bấm Lưu nháp.';});}catch(e){_fail(e);}
  }
  Future<void> _openImport()async{
    if(_busy||_dialog||_background||_model.dirty||_model.base.meta.approved||_phase!=_Phase.ready||_paste.text.trim().isNotEmpty||!widget.identity.usable)return;
    FocusManager.instance.primaryFocus?.unfocus();_timer?.cancel();setState(()=>_phase=_Phase.action);
    try{
      final result=await Navigator.of(context).push<DraftView>(MaterialPageRoute(builder:(_)=>PptxReview(api:widget.api,identity:widget.identity,initial:_model.base)));
      if(!mounted||_phase==_Phase.denied)return;
      if(!widget.identity.usable){_hide('Phiên xác thực hết hạn.');return;}
      if(result!=null)_reset(result);
      else{setState(()=>_phase=_Phase.ready);await _check();}
    }catch(e){_fail(e);}
  }
  Future<void> _action(String kind)async{
    if(_busy||_phase!=_Phase.ready||_model.dirty||_paste.text.trim().isNotEmpty||_dialog||_background||!widget.identity.usable)return;
    final base=_model.base;
    if(kind=='approve'&&!_canApprove||kind=='clone'&&!base.meta.approved||kind=='delete'&&base.meta.approved)return;
    if(kind!='clone'){
      final yes=await _ask(kind=='approve'?'Duyệt revision?':'Xóa bản nháp?',kind=='approve'?'Duyệt '+base.slides.length.toString()+' slide đã lưu ở v'+base.meta.version.toString()+'. Revision bất biến; không bắt đầu live.':'Chỉ xóa bản nháp hiện tại, không xóa phòng hoặc revision đã duyệt.',kind=='approve'?'Xác nhận duyệt':'Xác nhận xóa');
      if(!yes||!mounted||_phase!=_Phase.ready||_model.dirty||!widget.identity.usable)return;
    }
    _timer?.cancel();setState((){_phase=_Phase.action;_error='';});
    try{
      if(kind=='delete'){
        await widget.api.deleteDraft(widget.identity,base);
        if(mounted&&_phase!=_Phase.denied)_pop();
      }else{
        final d=kind=='clone'?await widget.api.cloneDraft(widget.identity,base):await widget.api.approveDraft(widget.identity,base);
        if(mounted&&_phase!=_Phase.denied&&widget.identity.usable)_reset(d);
      }
    }catch(e){_fail(e,catalog:kind!='approve');}
  }
  void _pop(){
    if(!mounted)return;
    _timer?.cancel();setState(()=>_allowPop=true);
    WidgetsBinding.instance.addPostFrameCallback((_){if(mounted)Navigator.of(context).pop();});
  }
  Future<void> _back()async{
    if(_busy||_dialog)return;
    if(_phase!=_Phase.denied&&(_model.dirty||_paste.text.trim().isNotEmpty)){
      if(!await _ask('Rời bản nháp?','Nội dung chưa lưu chỉ nằm trong bộ nhớ. Rời editor sẽ bỏ thay đổi local.','Bỏ thay đổi')||!mounted)return;
    }
    _pop();
  }
  void _add(){
    if(!_editable||_model.slides.length>=maxDraftSlides)return;
    final s=EditSlide.create(template:_model.slides.isEmpty?'title':'content');
    _change(_model.edit(slides:[..._model.slides,s]));_select(s.key,edit:true);
  }
  void _applyPaste(){
    if(!_editable)return;
    try{
      final rows=parsePastedSlides(_paste.text);
      if(rows.length+_model.slides.length>maxDraftSlides)throw const FormatException('PASTE_LIMIT');
      _change(_model.edit(slides:[..._model.slides,...rows]));_paste.clear();setState(()=>_error='');_select(rows.first.key,edit:true);
    }catch(_){setState(()=>_error='Nội dung dán không hợp lệ. Tối đa 60 slide, 40.000 ký tự; tiêu đề 200, nội dung 8.000.');}
  }
  void _move(int delta){
    final i=_index,j=i+delta;
    if(!_editable||i<0||j<0||j>=_model.slides.length)return;
    final rows=[..._model.slides],slide=rows.removeAt(i);rows.insert(j,slide);_change(_model.edit(slides:rows));
  }
  Future<void> _remove()async{
    final i=_index;
    if(!_editable||i<0||_model.slides.length<=1)return;
    if(!await _ask('Xóa slide?','Slide đang chọn sẽ bị xóa khi lưu.','Xác nhận xóa slide')||!mounted||!_editable)return;
    final rows=[..._model.slides]..removeAt(i);
    _change(_model.edit(slides:rows));_select(rows[i>=rows.length?rows.length-1:i].key);
  }
  String get _label=>_phase==_Phase.denied?'Không có quyền':_model.base.meta.approved?'Đã duyệt · bất biến':switch(_phase){
    _Phase.saving=>'Đang lưu',_Phase.checking=>'Đang kiểm tra',_Phase.paused=>'Tạm dừng lưu',_Phase.manual=>'Cần lưu thủ công',_Phase.conflict=>'Xung đột phiên bản',_Phase.action=>'Đang thực hiện',_=>_model.dirty?'Chưa lưu':'Đã lưu'};
  Widget _scroll(List<Widget> rows,String name)=>SingleChildScrollView(key:ValueKey(name),padding:const EdgeInsets.all(12),child:Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[for(final r in rows)...[r,const SizedBox(height:12)]]));
  Widget _outline()=>Panel(children:[
    heading('Slides · '+_model.slides.length.toString()+'/60'),
    for(var i=0;i<_model.slides.length;i++)
      OutlinedButton(key:ValueKey('author-slide-'+i.toString()),style:_model.slides[i].key==_selected?OutlinedButton.styleFrom(backgroundColor:const Color(0xFFE9EFFF)):null,
        onPressed:()=>_select(_model.slides[i].key,edit:true),child:Text((i+1).toString()+'. '+_model.slides[i].title+' · '+_template(_model.slides[i].template))),
    FilledButton(key:const ValueKey('author-add'),onPressed:_editable&&_model.slides.length<60?_add:null,child:const Text('+ Thêm slide')),
    Wrap(spacing:8,runSpacing:8,children:[
      OutlinedButton(key:const ValueKey('author-up'),onPressed:_editable&&_index>0?()=>_move(-1):null,child:const Text('Lên')),
      OutlinedButton(key:const ValueKey('author-down'),onPressed:_editable&&_index>=0&&_index<_model.slides.length-1?()=>_move(1):null,child:const Text('Xuống')),
      OutlinedButton(key:const ValueKey('author-remove'),onPressed:_editable&&_index>=0&&_model.slides.length>1?_remove:null,child:const Text('Xóa slide'))]),
    if(!_model.base.meta.approved)...[
      TextField(key:const ValueKey('author-paste'),controller:_paste,enabled:_editable,minLines:3,maxLines:5,onChanged:(_)=>setState((){}),decoration:const InputDecoration(labelText:'Dán nội dung',hintText:'Tiêu đề, nội dung; --- trên dòng riêng')),
      OutlinedButton(key:const ValueKey('author-paste-apply'),onPressed:_editable&&_paste.text.trim().isNotEmpty?_applyPaste:null,child:const Text('Thêm từ văn bản')),
    ],
    muted(pptxEnabled?'AI chưa khả dụng. PPTX chỉ nhập văn bản và notes.':'AI và PPTX chưa khả dụng. Không gửi nội dung đến AI.'),
    if(pptxEnabled&&!_model.base.meta.approved)OutlinedButton(key:const ValueKey('open-pptx-import'),onPressed:!_busy&&!_dialog&&!_model.dirty&&_phase==_Phase.ready&&_paste.text.trim().isEmpty?_openImport:null,child:const Text('Nhập PPTX')),
    if(!_model.base.meta.approved)OutlinedButton(key:const ValueKey('author-delete'),onPressed:_phase==_Phase.ready&&!_model.dirty&&!_dialog&&_paste.text.trim().isEmpty?()=>_action('delete'):null,child:const Text('Xóa bản nháp')),
  ]);
  Widget _fields(){
    final s=_slide;
    return Panel(children:[
      heading('Chỉnh sửa slide'),
      if(s==null)muted('Thêm slide để bắt đầu.')else ...[
        TextField(key:const ValueKey('author-slide-title'),controller:_slideTitle,enabled:_editable,onChanged:(v)=>_editSlide(title:v),decoration:const InputDecoration(labelText:'Tiêu đề slide')),
        TextField(key:const ValueKey('author-slide-body'),controller:_body,enabled:_editable,minLines:3,maxLines:6,keyboardType:TextInputType.multiline,onChanged:(v)=>_editSlide(body:v),decoration:const InputDecoration(labelText:'Nội dung slide')),
        muted(_body.text.runes.length.toString()+'/8.000 ký tự'),
        DropdownButtonFormField<String>(
          key:ValueKey('author-template-'+s.key),
          initialValue:s.template,
          // Bound the dropdown's internal selected-item Row even at 2x text.
          // Variable-height entries can wrap instead of reducing text size.
          isExpanded:true,itemHeight:null,
          decoration:const InputDecoration(labelText:'Template'),
          items:[for(final v in draftTemplates)DropdownMenuItem(value:v,child:Text(_template(v),softWrap:true))],
          onChanged:_editable?(v){if(v!=null)_editSlide(template:v);}:null),
        TextField(key:const ValueKey('author-notes'),controller:_notes,enabled:_editable,minLines:3,maxLines:5,keyboardType:TextInputType.multiline,onChanged:(v)=>_editSlide(notes:v),decoration:const InputDecoration(labelText:'Speaker notes · Riêng tư')),
        muted(_notes.text.runes.length.toString()+'/8.000 ký tự'),
      ],
      OutlinedButton(onPressed:s==null?null:(){FocusManager.instance.primaryFocus?.unfocus();setState(()=>_tab=2);},child:const Text('Xem trước')),
    ]);
  }
  Widget _preview(){
    final s=_slide;
    return Panel(children:[heading('Preview 16:9'),
      if(s!=null)AspectRatio(key:const ValueKey('author-preview'),aspectRatio:16/9,child:Container(
        padding:const EdgeInsets.all(16),decoration:BoxDecoration(color:pfStage,borderRadius:BorderRadius.circular(8)),
        child:SingleChildScrollView(child:Column(crossAxisAlignment:s.template=='title'?CrossAxisAlignment.center:CrossAxisAlignment.start,children:[
          Text(s.template=='quiz'?'QUIZ · PLACEHOLDER':'PRESENTFLOW',style:const TextStyle(color:Color(0xFFA9C5FF),fontWeight:FontWeight.bold,fontSize:13)),
          const SizedBox(height:8),Text(s.title,style:const TextStyle(color:Colors.white,fontSize:22,fontWeight:FontWeight.bold)),
          const SizedBox(height:8),Text(s.body,style:const TextStyle(color:Colors.white,fontSize:16))
        ]))))else muted('Chưa có slide.'),
      if(s!=null)Wrap(spacing:8,children:[
        OutlinedButton(onPressed:_index>0?()=>_select(_model.slides[_index-1].key):null,child:const Text('Trước')),
        OutlinedButton(onPressed:_index<_model.slides.length-1?()=>_select(_model.slides[_index+1].key):null,child:const Text('Tiếp'))]),
      muted('Preview văn bản; không phải PowerPoint renderer. Ghi chú không nằm trong preview.')
    ]);
  }
  Widget _compare(){
    final remote=_remote!;
    Widget version(String title,String name,List<EditSlide> rows)=>Panel(children:[
      heading(title),Text(name),for(var i=0;i<rows.length;i++)...[Text((i+1).toString()+'. '+rows[i].title,style:const TextStyle(fontWeight:FontWeight.w600)),SelectableText(rows[i].body),SelectableText('Ghi chú: '+rows[i].notes)]
    ]);
    return Panel(children:[
      heading('So sánh phiên bản'),muted('Local v'+_model.base.meta.version.toString()+' · Máy chủ v'+remote.meta.version.toString()),
      version('Nội dung local',_model.title,_model.slides),
      version('Nội dung máy chủ',remote.meta.title,remote.slides),
      OutlinedButton(key:const ValueKey('author-use-remote'),onPressed:_chooseRemote,child:const Text('Dùng bản máy chủ')),
      FilledButton(key:const ValueKey('author-keep-local'),onPressed:remote.meta.approved?null:_keepLocal,child:const Text('Giữ nội dung local')),
      if(remote.meta.approved)muted('Revision đã duyệt không thể ghi đè. Sao chép nội dung cần giữ trước khi dùng bản máy chủ.'),
    ]);
  }
  @override Widget build(BuildContext context){
    final approved=_model.base.meta.approved,hidden=_phase==_Phase.denied||!widget.identity.usable;
    final keyboard=MediaQuery.viewInsetsOf(context).bottom>0;
    return PopScope(canPop:_allowPop,onPopInvokedWithResult:(didPop,result){if(!didPop)unawaited(_back());},child:Scaffold(
      resizeToAvoidBottomInset:true,
      appBar:AppBar(title:const Text('Slide Editor'),leading:IconButton(tooltip:'Về danh sách bản nháp',onPressed:_busy?null:_back,icon:const Icon(Icons.arrow_back))),
      body:SafeArea(child:hidden?_scroll([notice(_error.isEmpty?'Không thể truy cập bản nháp.':_error,error:true),OutlinedButton(onPressed:_back,child:const Text('Về danh sách'))],'author-hidden'):
      LayoutBuilder(builder:(context,box){
        final wide=box.maxWidth>=768;
        final status=Semantics(liveRegion:true,child:Text(
          'R'+_model.base.meta.revision.toString()+' · v'+_model.base.meta.version.toString()+' · '+_label,
          key:const ValueKey('author-status'),softWrap:true,
          style:const TextStyle(fontSize:14,fontWeight:FontWeight.w600)));
        final save=FilledButton(key:const ValueKey('author-save'),onPressed:_canSave?_save:null,child:const Text('Lưu nháp',textAlign:TextAlign.center));
        final actions=keyboard&&!approved
          ?Row(crossAxisAlignment:CrossAxisAlignment.center,children:[
            Expanded(child:status),const SizedBox(width:8),
            ConstrainedBox(constraints:BoxConstraints(maxWidth:box.maxWidth*.46),child:save)])
          :Wrap(spacing:8,runSpacing:4,crossAxisAlignment:WrapCrossAlignment.center,children:[
            status,if(!approved)save,
            if(!keyboard)...[
              if(approved)FilledButton(key:const ValueKey('author-clone'),onPressed:_phase==_Phase.ready&&!_dialog?()=>_action('clone'):null,child:const Text('Clone bản nháp',textAlign:TextAlign.center))
              else OutlinedButton(key:const ValueKey('author-approve'),onPressed:_canApprove?()=>_action('approve'):null,child:const Text('Duyệt revision',textAlign:TextAlign.center)),
            ],
          ]);
        // Keep editor space available on short landscape/IME viewports.
        // Scroll the footer at extreme heights, never clamp text scale.
        final footer=Material(key:const ValueKey('author-footer'),elevation:4,color:Colors.white,
          child:ConstrainedBox(constraints:BoxConstraints(maxHeight:box.maxHeight*.55),
            child:SingleChildScrollView(key:const ValueKey('author-footer-scroll'),
              padding:const EdgeInsets.fromLTRB(12,6,12,6),child:actions)));
        final top=Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
          TextField(key:const ValueKey('author-deck-title'),controller:_title,enabled:_editable,onChanged:(v)=>_change(_model.edit(title:v)),decoration:const InputDecoration(labelText:'Tên bài trình chiếu')),
          if(!_model.valid&&!approved)muted('Cần 1–60 slide và tiêu đề hợp lệ. Autosave 900ms.'),
          if(_error.isNotEmpty)notice(_error,error:true),
          if(_phase==_Phase.paused&&!_catalogRequired)OutlinedButton(key:const ValueKey('author-check'),onPressed:_check,child:const Text('Kiểm tra bản máy chủ')),
          if(_catalogRequired)OutlinedButton(onPressed:_back,child:const Text('Tải lại danh sách để kiểm tra')),
        ]);
        Widget content;
        if(_phase==_Phase.conflict&&_remote!=null){content=_scroll([top,_compare()],'author-conflict-scroll');}
        else if(wide){
          content=Row(key:const ValueKey('author-wide'),crossAxisAlignment:CrossAxisAlignment.stretch,children:[
            Expanded(flex:2,child:_scroll([_outline()],'author-outline-scroll')),
            Expanded(flex:3,child:_scroll([top,_fields(),if(!keyboard)_preview()],'author-edit-scroll'))
          ]);
        }else{
          content=Column(key:const ValueKey('author-compact'),children:[
            if(!keyboard)Wrap(spacing:6,children:[
              TextButton(key:const ValueKey('author-outline-tab'),onPressed:()=>setState(()=>_tab=0),child:const Text('Outline')),
              TextButton(key:const ValueKey('author-edit-tab'),onPressed:()=>setState(()=>_tab=1),child:const Text('Chỉnh sửa')),
              TextButton(key:const ValueKey('author-preview-tab'),onPressed:()=>setState(()=>_tab=2),child:const Text('Xem trước'))]),
            Expanded(child:_scroll([top,if(_tab==0)_outline()else if(_tab==1)_fields()else _preview()],'author-compact-scroll')),
          ]);
        }
        return Column(children:[if(_busy)const LinearProgressIndicator(),Expanded(child:content),footer]);
      }))));
  }
}
