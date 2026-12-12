import 'dart:async';
import 'dart:typed_data';
import 'package:material_ui/material_ui.dart';
import '../domain/models.dart';
import '../domain/authoring.dart';
import '../domain/pptx_import.dart';
import '../infrastructure/api.dart';
import '../infrastructure/pptx_picker.dart';
import 'common.dart';

String _importError(Object e){
  if(e is ApiFailure){
    switch(e.code){
      case 'STALE_DRAFT':return 'Bản nháp đã đổi phiên bản. Hủy candidate cũ và nhập lại.';
      case 'IMPORT_PENDING':return 'Đã có bản import đang chờ. Kiểm tra máy chủ.';
      case 'IMPORT_QUOTA':return 'Đã có 3 bản import đang chờ.';
      case 'IMPORT_BUSY':return 'Worker đang bận. Kiểm tra lại trước khi tải lên.';
      case 'PAYLOAD_TOO_LARGE':return 'Tệp vượt giới hạn 20 MiB.';
      case 'PICKER_UNAVAILABLE':return 'Không thể mở bộ chọn tệp trên thiết bị này.';
      case 'PPTX_RESOURCE_LIMIT':return 'Worker vượt giới hạn tài nguyên.';
      case 'INVALID_INPUT':return 'Chọn tệp .pptx hợp lệ, kiểm tra giới hạn 60 slide.';
      case 'REVISION_APPROVED':return 'Revision đã được duyệt.';
    }
    if(e.code.startsWith('PPTX_'))return 'Tệp bị từ chối theo chính sách PPTX: '+e.code;
  }
  return message(e)+' Kiểm tra máy chủ trước khi thử lại.';
}
class PptxReview extends StatefulWidget{
  final PresentFlowApi api;
  final Identity identity;
  final DraftView initial;
  const PptxReview({super.key,required this.api,required this.identity,required this.initial});
  @override State<PptxReview> createState()=>_PptxReviewState();
}
class _PptxReviewState extends State<PptxReview>{
  late DraftView _base;
  ImportCandidate? _candidate;
  Uint8List? _file;
  bool _busy=false,_ready=false,_denied=false,_confirmed=false;
  int _selected=0;
  String _mode='append',_error='';
  Timer? _identityExpiry,_candidateExpiry;
  bool get _usable=>mounted&&!_denied&&widget.identity.usable;
  bool get _stale=>_candidate!=null&&(_candidate!.sourceVersion!=_base.meta.version||_base.meta.approved);
  int get _count=>(_mode=='append'?_base.slides.length:0)+(_candidate?.slides.length??0);
  @override void initState(){
    super.initState();_base=widget.initial;
    _identityExpiry=Timer(widget.identity.expiresAt.difference(DateTime.now()),(){
      if(mounted){widget.identity.clear();_hide('Phiên xác thực hết hạn.');}
    });
    unawaited(_refresh());
  }
  @override void dispose(){_identityExpiry?.cancel();_candidateExpiry?.cancel();_candidate=null;_file=null;super.dispose();}
  void _hide(String error){
    _candidateExpiry?.cancel();setState((){_candidate=null;_file=null;_denied=true;_ready=false;_confirmed=false;_error=error;});
  }
  void _fail(Object e){
    if(!mounted||_denied)return;
    if(e is ApiFailure&&e.status==401)widget.identity.clear();
    if(e is ApiFailure&&[401,403,404].contains(e.status)||!widget.identity.usable){_hide(_importError(e));return;}
    setState((){_ready=false;_confirmed=false;_error=_importError(e);});
  }
  void _setCandidate(ImportCandidate? c){
    _candidateExpiry?.cancel();
    setState((){
      if(_candidate?.id!=c?.id)_mode='append';
      _candidate=c;_selected=0;_confirmed=false;
    });
    if(c!=null){
      _candidateExpiry=Timer(c.expiresAt.difference(DateTime.now()),(){
        if(mounted&&!_denied)setState((){_candidate=null;_ready=false;_confirmed=false;_error='Bản import đã hết hạn. Kiểm tra máy chủ.';});
      });
    }
  }
  Future<void> _refresh()async{
    if(_busy||!_usable)return;
    // A different client may have staged a review since this file was picked.
    setState((){_busy=true;_ready=false;_error='';_confirmed=false;_file=null;});
    try{
      final m=_base.meta,d=await widget.api.draft(widget.identity,m.roomId,m.id);
      final c=await widget.api.getImport(widget.identity,d);
      if(!_usable)return;
      if(!m.same(d.meta)||d.meta.version<m.version)invalid();
      setState((){_base=d;_ready=true;});_setCandidate(c);
    }catch(e){_fail(e);}
    finally{if(mounted)setState(()=>_busy=false);}
  }
  Future<void> _pick()async{
    if(_busy||!_ready||!_usable||_candidate!=null||_base.meta.approved)return;
    setState((){_busy=true;_error='';_file=null;});
    try{final bytes=await pickPptx();if(_usable)setState(()=>_file=bytes);}
    catch(e){_fail(e);}
    finally{if(mounted)setState(()=>_busy=false);}
  }
  Future<void> _upload()async{
    final bytes=_file;if(_busy||!_ready||!_usable||bytes==null||_candidate!=null||_base.meta.approved)return;
    setState((){_busy=true;_ready=false;_error='';_file=null;});
    try{final c=await widget.api.uploadImport(widget.identity,_base,bytes);if(_usable){_setCandidate(c);setState(()=>_ready=true);}}
    catch(e){_fail(e);}
    finally{if(mounted)setState(()=>_busy=false);}
  }
  Future<void> _cancel()async{
    final c=_candidate;if(c==null||_busy||!_usable)return;
    final yes=await showDialog<bool>(context:context,builder:(ctx)=>AlertDialog(scrollable:true,title:const Text('Hủy bản import?'),content:const Text('Draft hiện tại không thay đổi.'),actions:[
      TextButton(onPressed:()=>Navigator.pop(ctx,false),child:const Text('Quay lại')),
      FilledButton(onPressed:()=>Navigator.pop(ctx,true),child:const Text('Xác nhận hủy import'))]))??false;
    if(!yes||!_usable||_busy||_candidate?.id!=c.id)return;
    setState((){_busy=true;_ready=false;_error='';_confirmed=false;});
    try{await widget.api.cancelImport(widget.identity,_base,c);if(_usable){_setCandidate(null);setState(()=>_ready=true);}}
    catch(e){if(e is ApiFailure&&e.status==404&&_usable){_setCandidate(null);setState(()=>_error='Candidate không còn khả dụng. Kiểm tra máy chủ.');}else{_fail(e);}}
    finally{if(mounted)setState(()=>_busy=false);}
  }
  Future<void> _apply()async{
    final c=_candidate;
    if(c==null||_busy||!_ready||!_usable||_stale||!_confirmed||_count>60||c.expired)return;
    setState((){_busy=true;_ready=false;_confirmed=false;_error='';});
    try{
      final d=await widget.api.applyImport(widget.identity,_base,c,_mode);
      if(_usable){_setCandidate(null);setState(()=>_busy=false);Navigator.of(context).pop(d);}
    }catch(e){_fail(e);}
    finally{if(mounted)setState(()=>_busy=false);}
  }
  @override Widget build(BuildContext context){
    final c=_candidate;
    return PopScope(canPop:!_busy,child:Scaffold(appBar:AppBar(title:const Text('Nhập PPTX'),leading:BackButton(onPressed:_busy?(){}:()=>Navigator.of(context).pop())),
      body:SafeArea(child:boundedScroll([
        if(!_usable)notice(_error.isEmpty?'Không thể truy cập bản import.':_error,error:true)else ...[
          const Tag('PRIVATE IMPORT'),heading(_base.meta.title+' · v'+_base.meta.version.toString()),
          muted('Chỉ nhập văn bản và speaker notes. File gốc không lưu. Bản review hết hạn trong 24 giờ.'),
          if(_error.isNotEmpty)notice(_error,error:true),
          if(_busy)const LinearProgressIndicator(),
          OutlinedButton(key:const ValueKey('pptx-refresh'),onPressed:_busy?null:_refresh,child:const Text('Kiểm tra bản import trên máy chủ')),
          if(c==null)Panel(children:[
            heading('Chọn tệp .pptx'),
            muted('Tối đa 20 MiB. Không gửi đến AI.'),
            OutlinedButton(key:const ValueKey('pptx-pick'),onPressed:_ready&&!_busy&&!_base.meta.approved?_pick:null,child:const Text('Chọn tệp PPTX')),
            if(_file!=null)Text('Đã chọn tệp · '+_file!.length.toString()+' bytes'),
            FilledButton(key:const ValueKey('pptx-upload'),onPressed:_ready&&!_busy&&_file!=null&&!_base.meta.approved?_upload:null,child:const Text('Tải lên để review'))
          ])else ...[
            Panel(children:[heading('Review '+c.slides.length.toString()+' slide'),
              muted('Nguồn v'+c.sourceVersion.toString()+' · Hết hạn '+c.expiresAt.toLocal().toString()),
              if(_stale)notice('Bản import không còn khớp phiên bản. Hủy và nhập lại.',error:true),
              heading('Cảnh báo fidelity'),for(final w in c.warnings)Text(importWarningLabels[w]!)]),
            LayoutBuilder(builder:(context,box){
              final s=c.slides[_selected];
              final outline=Panel(children:[heading('Slides'),for(var i=0;i<c.slides.length;i++)
                OutlinedButton(key:ValueKey('pptx-slide-'+i.toString()),onPressed:()=>setState(()=>_selected=i),child:Text((i+1).toString()+'. '+c.slides[i].slide.title))]);
              final preview=Panel(children:[heading('Preview 16:9'),
                AspectRatio(key:const ValueKey('pptx-preview'),aspectRatio:16/9,child:Container(color:pfStage,padding:const EdgeInsets.all(12),child:SingleChildScrollView(child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
                  Text(s.slide.title,style:const TextStyle(color:Colors.white,fontSize:22,fontWeight:FontWeight.w700)),
                  Text(s.slide.body,style:const TextStyle(color:Colors.white,fontSize:16))])))),
                heading('Speaker notes · Riêng tư'),SelectableText(s.slide.notes.isEmpty?'Không có ghi chú.':s.slide.notes),
                for(final w in s.warnings)notice(importWarningLabels[w]!)]);
              return box.maxWidth>=720?Row(crossAxisAlignment:CrossAxisAlignment.start,children:[Expanded(flex:2,child:outline),const SizedBox(width:12),Expanded(flex:3,child:preview)]):Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[outline,const SizedBox(height:12),preview]);
            }),
            Panel(children:[heading('Áp dụng vào bản nháp'),
              muted('Có thể chỉnh sửa sau khi áp dụng. Không duyệt hoặc bắt đầu live.'),
              OutlinedButton(key:const ValueKey('pptx-append'),onPressed:_busy?null:()=>setState((){_mode='append';_confirmed=false;}),child:Text((_mode=='append'?'✓ ':'')+'Thêm vào cuối draft')),
              OutlinedButton(key:const ValueKey('pptx-replace'),onPressed:_busy?null:()=>setState((){_mode='replace';_confirmed=false;}),child:Text((_mode=='replace'?'✓ ':'')+'Thay toàn bộ slide')),
              Text('Sau áp dụng: '+_count.toString()+'/60 slide.'),
              CheckboxListTile(key:const ValueKey('pptx-confirm'),value:_confirmed,contentPadding:EdgeInsets.zero,onChanged:_busy||!_ready||_stale||_count>60?null:(v)=>setState(()=>_confirmed=v??false),title:Text('Tôi đã kiểm tra nội dung và cảnh báo; đồng ý '+(_mode=='replace'?'thay toàn bộ slide':'thêm slide')+'.')),
              FilledButton(key:const ValueKey('pptx-apply'),onPressed:!_busy&&_ready&&!_stale&&_confirmed&&_count<=60?_apply:null,child:const Text('Áp dụng vào bản nháp')),
              OutlinedButton(key:const ValueKey('pptx-cancel'),onPressed:_busy?null:_cancel,child:const Text('Hủy bản import'))
            ])
          ]
        ]
      ],key:'pptx-review-scroll'))));
  }
}
