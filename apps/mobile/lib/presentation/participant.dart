import 'dart:async';
import 'package:material_ui/material_ui.dart';
import '../application/participant.dart';
import '../application/notes.dart';
import '../domain/models.dart';
import '../infrastructure/api.dart';
import '../infrastructure/realtime.dart';
import 'common.dart';

enum PersonalTab {slides,notes,materials}
class ParticipantPage extends StatefulWidget{
  final PresentFlowApi api;final GuestJoin join;final LinkFactory links;final VoidCallback exit;
  final ValueChanged<TerminalReason> onTerminal;
  const ParticipantPage({super.key,required this.api,required this.join,required this.links,required this.exit,required this.onTerminal});
  @override State<ParticipantPage> createState()=>_ParticipantPageState();
}
class _ParticipantPageState extends State<ParticipantPage> with WidgetsBindingObserver{
  late final ParticipantController _session;
  late final NotesStore _notes;
  late final StreamSubscription<void> _sub;
  late final Timer _scheduler;
  final _due=<String,DateTime>{};
  final _errors=<String,String>{};
  final _blocked=<String>{};
  PersonalTab _tab=PersonalTab.slides;
  bool _collapsed=false,_saving=false,_leaving=false,_terminalSent=false;
  bool _ready=false;
  @override void initState(){
    super.initState();WidgetsBinding.instance.addObserver(this);
    _session=ParticipantController(widget.api,widget.join,widget.links);
    _notes=NotesStore(_session);
    _sub=_session.changes.listen((_){
      if(!mounted)return;
      final terminal=_session.terminal;
      if(terminal!=null){
        _due.clear();_errors.clear();_blocked.clear();
        if(!_terminalSent){
          _terminalSent=true;
          // Release GuestJoin and initial snapshot in the root, not only the
          // visible stage. A delayed UI callback cannot revive this page.
          WidgetsBinding.instance.addPostFrameCallback((_){if(mounted)widget.onTerminal(terminal);});
        }
      }else if(!_ready&&_session.accessReady){
        for(final id in _due.keys.toList())_due[id]=DateTime.now();
      }
      _ready=_session.accessReady;setState((){});
    });
    _scheduler=Timer.periodic(const Duration(milliseconds:200),(_)=>unawaited(_syncOne()));
    _session.start();
  }
  @override void dispose(){
    WidgetsBinding.instance.removeObserver(this);_scheduler.cancel();unawaited(_sub.cancel());_notes.dispose();_session.dispose();super.dispose();
  }
  @override void didChangeAppLifecycleState(AppLifecycleState state){
    if(state==AppLifecycleState.resumed)_session.resume();
    else if(state==AppLifecycleState.paused||state==AppLifecycleState.hidden||state==AppLifecycleState.detached)_session.pause();
  }
  Future<void> _syncOne()async{
    if(!mounted||_saving||!_session.accessReady||_session.terminal!=null)return;
    final now=DateTime.now();
    String? id;
    for(final item in _due.entries){
      if(_blocked.contains(item.key)||item.value.isAfter(now))continue;
      final e=_notes.open(item.key);
      if(!e.busy&&(e.needsRead||e.dirty&&e.conflict==null)){id=item.key;break;}
    }
    if(id==null)return;
    final selected=id;
    _saving=true;setState((){});
    try{
      final future=_notes.sync(selected);
      if(mounted)setState((){});
      await future;
      if(!mounted||_session.terminal!=null)return;
      _errors.remove(selected);
      // Preserve an edit's more recent debounce deadline while a save
      // was in flight; never replace an immutable pending write.
      final entry=_notes.open(selected);
      if(entry.dirty&&entry.conflict==null&&!(_due[selected]?.isAfter(now)??false)){
        _due[selected]=DateTime.now().add(const Duration(milliseconds:800));
      }
    }catch(e){
      if(!mounted||_session.terminal!=null)return;
      _errors[selected]=message(e);
      _due[selected]=DateTime.now().add(const Duration(seconds:2));
      if(e is ApiFailure&&([404,422].contains(e.status)||e.code=='NOTE_VERSION_EXHAUSTED'))_blocked.add(selected);
    }finally{_saving=false;if(mounted)setState((){});}
  }
  void _touch(String id,{bool immediate=true}){
    _notes.open(id);
    _due[id]=DateTime.now().add(Duration(milliseconds:immediate?0:800));
  }
  void _select(String id){
    if(!_session.review(id))return;
    setState(()=>_collapsed=false);
    if(_tab==PersonalTab.notes)_touch(id);
  }
  void _open(PersonalTab tab){
    final id=_session.selectedId;
    if(id==null)return;
    if(tab!=PersonalTab.slides)_session.review(id);
    setState(()=>_tab=tab);
    if(tab==PersonalTab.notes)_touch(id);
  }
  void _goLive(){FocusScope.of(context).unfocus();setState(()=>_tab=PersonalTab.slides);_session.goLive();}
  Future<void> _leave()async{
    if(_leaving||_session.terminal!=null)return;
    _leaving=true;
    final ok=await confirm(context,'Rời phiên trình chiếu?',_notes.unsaved?'Còn ghi chú chưa lưu. Rời phiên sẽ bỏ bản nháp chưa được xác nhận.':'Bạn sẽ cần mã tham gia để vào lại với membership mới.','Xác nhận rời phiên');
    if(!mounted)return;
    _leaving=false;
    if(ok){_session.leave();widget.exit();}
  }
  int _ordinal(Snapshot s,String id)=>s.released.firstWhere((r)=>r.id==id).ordinal;
  @override Widget build(BuildContext context){
    final snap=_session.snapshot,id=_session.selectedId;
    if(snap==null||id==null)return const Scaffold(body:Center(child:Text('Đang đóng phiên trình chiếu…')));
    final current=snap.current!,review=!_session.following,ordinal=_ordinal(snap,id),liveOrdinal=_ordinal(snap,current.id);
    final keyboard=MediaQuery.viewInsetsOf(context).bottom>0;
    final connection=switch(_session.state){
      LinkState.connecting=>'Đang kết nối',LinkState.syncing=>'Đang đồng bộ',LinkState.realtime=>'Đã kết nối realtime',
      LinkState.httpFallback=>'Đồng bộ qua HTTP',LinkState.offline=>'Mất kết nối — bản gần nhất',LinkState.paused=>'Đã tạm dừng',LinkState.terminal=>'Phiên đã đóng'};
    final index=snap.released.indexWhere((s)=>s.id==id);
    return PopScope(canPop:false,onPopInvokedWithResult:(didPop,result){if(!didPop)unawaited(_leave());},child:Scaffold(
      appBar:AppBar(title:const Text('PresentFlow'),actions:[IconButton(tooltip:'Rời phiên',onPressed:_leave,icon:const Icon(Icons.exit_to_app))]),
      body:SafeArea(child:LayoutBuilder(builder:(context,box){
        final compact=_collapsed||keyboard||box.maxHeight<450;
        return Column(children:[
          if(review)ConstrainedBox(constraints:BoxConstraints(maxHeight:box.maxHeight*.45,maxWidth:1000),child:SingleChildScrollView(
            key:const ValueKey('pinned-mini'),padding:const EdgeInsets.fromLTRB(16,8,16,4),child:Panel(children:[
              Wrap(spacing:8,runSpacing:4,alignment:WrapAlignment.spaceBetween,crossAxisAlignment:WrapCrossAlignment.center,children:[
                Text('Mini Live · Slide $liveOrdinal',key:const ValueKey('mini-ordinal'),style:const TextStyle(fontWeight:FontWeight.w700)),
                if(!keyboard&&box.maxHeight>=450)TextButton(onPressed:()=>setState(()=>_collapsed=!_collapsed),child:Text(compact?'Mở Mini Live':'Thu gọn'))]),
              if(!compact)Stage(key:ValueKey('mini-${current.id}'),slide:current,ordinal:liveOrdinal,compact:true),
              FilledButton(onPressed:_goLive,child:const Text('Go Live — Về bài trình chiếu')),
            ]))),
          Expanded(child:boundedScroll([
            Tag(connection,key:const ValueKey('participant-connection'),color:_session.state==LinkState.realtime?pfSuccess:pfWarning),
            heading(review?'Không gian xem lại':'Theo dõi bài trình chiếu'),
            Wrap(spacing:12,runSpacing:4,children:[Tag(review?'Xem lại độc lập':'Follow Live'),Text('Sequence ${snap.seq}',key:const ValueKey('participant-sequence'),style:const TextStyle(color:pfMuted))]),
            OutlinedButton.icon(onPressed:_session.refresh,icon:const Icon(Icons.refresh),label:const Text('Đồng bộ lại')),
            if(!_session.accessReady)notice('Đang hiển thị nội dung đã nhận. Chưa tải nội dung mới cho đến khi đồng bộ quyền truy cập.'),
            Wrap(spacing:6,runSpacing:4,children:[
              for(final t in PersonalTab.values)ChoiceChip(
                label:Text(switch(t){PersonalTab.slides=>'Bài trình chiếu',PersonalTab.notes=>'Ghi chú',PersonalTab.materials=>'Tài liệu'}),
                selected:_tab==t,onSelected:(_)=>_open(t))]),
            if(_notes.unsaved)notice('Có ghi chú chưa được xác nhận lưu trong phiên này.'),
            if(_tab==PersonalTab.notes)
              _NotePanel(key:ValueKey('note-$id'),entry:_notes.open(id),ordinal:ordinal,online:_session.accessReady,error:_errors[id]??'',
                edit:(value){final e=_notes.open(id);e.edit(value);_errors.remove(id);_touch(id,immediate:false);setState((){});},
                save:(){_blocked.remove(id);_touch(id);unawaited(_syncOne());setState((){});},
                resolve:(keep){_notes.open(id).resolve(keepDraft:keep);_blocked.remove(id);_touch(id);setState((){});})
            else _ReleasedContent(key:ValueKey('${_tab.name}-$id'),session:_session,slideId:id,ordinal:ordinal,
              initial:id==current.id?current:null,online:_session.accessReady,materials:_tab==PersonalTab.materials),
            Wrap(alignment:WrapAlignment.spaceBetween,crossAxisAlignment:WrapCrossAlignment.center,spacing:8,runSpacing:4,children:[
              OutlinedButton(onPressed:index>0?()=>_select(snap.released[index-1].id):null,child:const Text('‹ Slide đã mở trước')),
              Text('Slide $ordinal'),OutlinedButton(onPressed:index+1<snap.released.length?()=>_select(snap.released[index+1].id):null,child:const Text('Slide đã mở tiếp ›'))]),
            Panel(children:[heading('Slide đã công bố'),muted('Chỉ hiển thị slide thực sự đã mở.'),
              Wrap(spacing:8,runSpacing:8,children:[for(final r in snap.released)OutlinedButton(
                key:ValueKey('released-${r.ordinal}'),style:id==r.id?OutlinedButton.styleFrom(backgroundColor:const Color(0xFFE9EFFF)):null,
                onPressed:()=>_select(r.id),child:Text('${r.ordinal}${r.id==current.id?' · Live':''}'))]),
              if(!review)FilledButton(onPressed:()=>_select(id),child:const Text('Xem lại độc lập'))]),
            muted('Quiz, câu hỏi và phản hồi thuộc các feature tương tác tiếp theo.'),
          ],key:'participant-scroll'))
        ]);
      }))));
  }
}

class _NotePanel extends StatefulWidget{
  final NoteDraft entry;final int ordinal;final bool online;final String error;
  final ValueChanged<String> edit;final VoidCallback save;final ValueChanged<bool> resolve;
  const _NotePanel({super.key,required this.entry,required this.ordinal,required this.online,required this.error,required this.edit,required this.save,required this.resolve});
  @override State<_NotePanel> createState()=>_NotePanelState();
}
class _NotePanelState extends State<_NotePanel>{
  late final TextEditingController _text;
  String _validation='';
  @override void initState(){super.initState();_text=TextEditingController(text:widget.entry.draft);}
  @override void didUpdateWidget(covariant _NotePanel old){
    super.didUpdateWidget(old);
    if(_text.text!=widget.entry.draft)_text.value=TextEditingValue(text:widget.entry.draft,selection:TextSelection.collapsed(offset:widget.entry.draft.length));
  }
  @override void dispose(){_text.dispose();super.dispose();}
  @override Widget build(BuildContext context){
    final e=widget.entry;
    if(e.ack==null)return Panel(children:[heading('Ghi chú riêng · Slide ${widget.ordinal}'),
      muted(widget.error.isNotEmpty?widget.error:widget.online?'Đang tải ghi chú…':'Chưa tải được ghi chú khi ngoại tuyến.'),
      if(e.busy)const LinearProgressIndicator(),OutlinedButton(onPressed:widget.online&&!e.busy?widget.save:null,child:const Text('Tải lại ghi chú'))]);
    final status=e.conflict!=null?'Xung đột phiên bản':e.busy?'Đang đồng bộ':e.dirty?widget.online?'Chưa lưu':'Bản nháp ngoại tuyến':'Đã lưu';
    return Panel(children:[
      heading('Ghi chú riêng · Slide ${widget.ordinal}'),const Tag('Chỉ mình bạn'),
      Tag(status,key:const ValueKey('note-status'),color:e.dirty?pfWarning:pfSuccess),
      Text('Version ${e.ack!.version}',key:const ValueKey('note-version'),style:const TextStyle(color:pfMuted)),
      TextField(key:const ValueKey('note-input'),controller:_text,minLines:5,maxLines:9,keyboardType:TextInputType.multiline,decoration:const InputDecoration(labelText:'Ghi chú của bạn',alignLabelWithHint:true),
        onChanged:(value){
          if(!validNote(value)){_text.value=TextEditingValue(text:e.draft,selection:TextSelection.collapsed(offset:e.draft.length));setState(()=>_validation='Tối đa 50.000 ký tự Unicode hợp lệ.');return;}
          if(_validation.isNotEmpty)setState(()=>_validation='');widget.edit(value);
        }),
      muted('${e.draft.runes.length} / 50.000 ký tự · Tự lưu khi có kết nối'),
      if(_validation.isNotEmpty)notice(_validation,error:true),
      if(widget.error.isNotEmpty)notice(widget.error,error:true),
      FilledButton(onPressed:widget.online&&!e.busy&&e.conflict==null&&(e.dirty||widget.error.isNotEmpty)?widget.save:null,child:const Text('Lưu ngay / Thử lại')),
      if(e.conflict!=null)Panel(children:[
        heading('Ghi chú đã thay đổi ở nơi khác'),muted('So sánh với bản nháp phía trên. Không tự động ghi đè.'),
        Text('Bản máy chủ · Version ${e.conflict!.version}'),SelectableText(e.conflict!.body,key:const ValueKey('note-conflict-body')),
        OutlinedButton(onPressed:widget.online&&!e.busy?()=>widget.resolve(false):null,child:const Text('Dùng bản máy chủ')),
        FilledButton(onPressed:widget.online&&!e.busy?()=>widget.resolve(true):null,child:const Text('Xác nhận lưu bản nháp'))]),
      muted('Bản nháp chỉ tồn tại trong phiên đang mở. Đóng ứng dụng hoặc rời phiên sẽ mất nội dung chưa lưu.'),
    ]);
  }
}

class _ReleasedContent extends StatefulWidget{
  final ParticipantController session;final String slideId;final int ordinal;final Slide? initial;
  final bool online,materials;
  const _ReleasedContent({super.key,required this.session,required this.slideId,required this.ordinal,this.initial,required this.online,required this.materials});
  @override State<_ReleasedContent> createState()=>_ReleasedContentState();
}
class _ReleasedContentState extends State<_ReleasedContent>{
  Slide? _slide;String? _assetId;bool _busy=false;String _error='';
  @override void initState(){super.initState();_slide=widget.initial;_load();}
  @override void didUpdateWidget(covariant _ReleasedContent old){
    super.didUpdateWidget(old);
    if(widget.initial!=null)_slide=widget.initial;
    if(widget.online&&!old.online)_load();
  }
  Future<void> _load()async{
    if(_busy||!widget.online)return;
    setState((){_busy=true;_error='';});
    try{
      final s=await widget.session.slide(widget.slideId);
      if(mounted)setState(()=>_slide=s);
    }catch(e){
      if(mounted)setState((){_error=message(e);if(e is ApiFailure&&[401,403,404,409].contains(e.status)){_slide=null;_assetId=null;}});
    }finally{if(mounted)setState(()=>_busy=false);}
  }
  @override void dispose(){_slide=null;_assetId=null;super.dispose();}
  @override Widget build(BuildContext context){
    final s=_slide;
    if(s==null)return Panel(children:[
      heading(widget.materials?'Tài liệu · Slide ${widget.ordinal}':'Slide ${widget.ordinal}'),
      muted(_error.isNotEmpty?_error:widget.online?'Đang tải slide…':'Chưa có nội dung trên thiết bị.'),
      if(_busy)const LinearProgressIndicator(),
      OutlinedButton(onPressed:widget.online&&!_busy?_load:null,child:const Text('Tải lại slide'))]);
    if(!widget.materials)return Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
      Stage(key:ValueKey('participant-stage-${s.id}'),slide:s,ordinal:widget.ordinal,load:widget.online?(id)=>widget.session.asset(s,id):null),
      if(_error.isNotEmpty)notice(_error)]);
    return Panel(children:[heading('Tài liệu · Slide ${widget.ordinal}'),const Tag('Đã cấp quyền'),
      if(_error.isNotEmpty)notice(_error,error:true),
      if(s.assets.isEmpty)muted('Slide này chưa có tài liệu đính kèm.')
      else...[
        Text('${s.assets.length} tài nguyên'),
        for(var i=0;i<s.assets.length;i++)OutlinedButton(key:ValueKey('material-${i+1}'),onPressed:widget.online?()=>setState(()=>_assetId=s.assets[i]):null,child:Text('Tài nguyên ${i+1}')),
        if(_assetId!=null&&s.assets.contains(_assetId))AssetView(key:ValueKey(_assetId),load:()=>widget.session.asset(s,_assetId!)),
        muted('Chỉ tải tài nguyên thuộc slide đã công bố. Xuất tệp vào bộ nhớ thiết bị sẽ bổ sung ở bước kiểm thử nền tảng.'),
      ]]);
  }
}
