import 'dart:convert';
import 'dart:async';
import 'package:material_ui/material_ui.dart';
import '../domain/models.dart';
import '../infrastructure/api.dart';

const pfBlue=Color(0xFF2457D6),pfStage=Color(0xFF13223B),pfCanvas=Color(0xFFF5F7FA),pfInk=Color(0xFF172033),pfMuted=Color(0xFF536176),pfBorder=Color(0xFFD7DEE8),pfSuccess=Color(0xFF16794B),pfWarning=Color(0xFF9A570B),pfError=Color(0xFFB42318);
String message(Object e)=>codeMessage(e is ApiFailure?e.code:'SERVICE_UNAVAILABLE');
String codeMessage(String code)=>switch(code){
  'UNAUTHORIZED'=>'Phiên xác thực không hợp lệ hoặc đã hết hạn.',
  'FORBIDDEN'=>'Bạn không có quyền thực hiện thao tác này.',
  'NOT_FOUND'=>'Không tìm thấy tài nguyên được phép truy cập.',
  'INVALID_INPUT'=>'Thông tin nhập chưa hợp lệ.',
  'JOIN_RATE_LIMITED'=>'Quá nhiều lượt tham gia. Thử lại sau một phút.',
  'STALE_SEQUENCE'=>'Phiên đã thay đổi. Kiểm tra trạng thái mới trước khi gửi lệnh.',
  'COMMAND_UNCONFIRMED'=>'Chưa xác nhận được lệnh. Thử lại đúng lệnh này.',
  'SESSION_ENDED'=>'Phiên trình chiếu đã kết thúc.',
  'NOTE_VERSION_EXHAUSTED'=>'Ghi chú đã đạt giới hạn phiên bản.',
  'SLIDE_BOUNDARY'=>'Đã tới giới hạn bài trình chiếu.',
  'SLIDE_ALREADY_CURRENT'=>'Slide này đang được trình chiếu.',
  'COMMAND_CONFLICT'=>'Mã lệnh không khớp. Hãy đồng bộ lại.',
  _=>'Không thể hoàn tất yêu cầu. Kiểm tra kết nối và thử lại.'
};
class Panel extends StatelessWidget {
  final List<Widget> children;
  const Panel({super.key,required this.children});
  // Paint the surface and interactive ink on the same Material. An opaque
  // DecoratedBox between ListTile and its Material hides ink and triggers a
  // Flutter debug assertion. Keep the existing border, radius and inset.
  @override Widget build(BuildContext context)=>Material(
    color:Colors.white,
    shape:RoundedRectangleBorder(side:const BorderSide(color:pfBorder),borderRadius:BorderRadius.circular(12)),
    clipBehavior:Clip.antiAlias,
    child:Padding(padding:const EdgeInsets.all(17),
      child:Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[for(var i=0;i<children.length;i++)...[if(i>0)const SizedBox(height:12),children[i]]])));
}
class Tag extends StatelessWidget{
  final String label;final Color color;
  const Tag(this.label,{super.key,this.color=pfBlue});
  @override Widget build(BuildContext context)=>Align(alignment:Alignment.centerLeft,child:Container(
    padding:const EdgeInsets.symmetric(horizontal:10,vertical:6),decoration:BoxDecoration(color:color.withValues(alpha:.09),borderRadius:BorderRadius.circular(8)),
    child:Text(label,style:TextStyle(fontSize:13,color:color,fontWeight:FontWeight.w600))));
}
Widget heading(String value)=>Text(value,style:const TextStyle(fontSize:22,fontWeight:FontWeight.w700,color:pfInk));
Widget muted(String value)=>Text(value,style:const TextStyle(color:pfMuted,height:1.4));
Widget notice(String value,{bool error=false})=>Semantics(liveRegion:true,child:Text(value,style:TextStyle(color:error?pfError:pfWarning,height:1.4)));
Widget boundedScroll(List<Widget> children,{String? key})=>LayoutBuilder(builder:(context,box)=>Center(child:ConstrainedBox(
  constraints:const BoxConstraints(maxWidth:1000),child:SingleChildScrollView(key:key==null?null:ValueKey(key),padding:const EdgeInsets.all(16),child:Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[for(var i=0;i<children.length;i++)...[if(i>0)const SizedBox(height:12),children[i]]])))));
Future<bool> confirm(BuildContext context,String title,String detail,String action)async=>
  await showDialog<bool>(context:context,builder:(c)=>AlertDialog(title:Text(title),content:Text(detail),actions:[
    TextButton(onPressed:()=>Navigator.pop(c,false),child:const Text('Hủy')),
    FilledButton(onPressed:()=>Navigator.pop(c,true),child:Text(action))]))??false;
typedef LoadAsset=Future<AssetBytes> Function(String id);
class Stage extends StatelessWidget{
  final Slide slide;final int? ordinal;final bool compact;final LoadAsset? load;
  const Stage({super.key,required this.slide,this.ordinal,this.compact=false,this.load});
  @override Widget build(BuildContext context)=>Container(
    width:double.infinity,padding:EdgeInsets.all(compact?12:20),decoration:BoxDecoration(color:pfStage,borderRadius:BorderRadius.circular(12)),
    child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
      Text(ordinal==null?'PRESENTFLOW':'SLIDE $ordinal',style:const TextStyle(color:Color(0xFFCBD9F0),fontSize:12,fontWeight:FontWeight.w600)),
      const SizedBox(height:8),Text(slide.title,style:TextStyle(color:Colors.white,fontSize:compact?17:26,fontWeight:FontWeight.w700,height:1.2),maxLines:compact?2:null,overflow:compact?TextOverflow.ellipsis:null),
      const SizedBox(height:8),Text(slide.body,style:TextStyle(color:Colors.white,fontSize:compact?13:17,height:1.4),maxLines:compact?2:null,overflow:compact?TextOverflow.ellipsis:null),
      if(!compact&&load!=null&&slide.assets.isNotEmpty)...[
        const SizedBox(height:12),AssetView(key:ValueKey(slide.assets.first),load:()=>load!(slide.assets.first),dark:true),
        if(slide.assets.length>1)Text('${slide.assets.length} tài nguyên · mở Tài liệu hoặc chọn tài nguyên',style:const TextStyle(color:Color(0xFFCBD9F0),fontSize:12)),
      ]
    ]));
}
/// Bytes stay within this widget. No disk cache, WebView, active markup or
/// arbitrary file paths. Resource widgets are removed when authorization ends.
class AssetView extends StatefulWidget{
  final Future<AssetBytes> Function() load;final bool dark;
  const AssetView({super.key,required this.load,this.dark=false});
  @override State<AssetView> createState()=>_AssetViewState();
}
class _AssetViewState extends State<AssetView>{
  AssetBytes? _asset;MemoryImage? _image;bool _busy=false;String _error='';
  @override void initState(){super.initState();_get();}
  Future<void> _get()async{
    if(_busy)return;
    setState((){_busy=true;_error='';});
    try{final a=await widget.load();if(mounted)setState((){_asset=a;if(a.mediaType.startsWith('image/')&&!a.attachment)_image=MemoryImage(a.bytes);});}
    catch(e){if(mounted)setState(()=>_error=message(e));}
    finally{if(mounted)setState(()=>_busy=false);}
  }
  @override void dispose(){final image=_image;if(image!=null)unawaited(image.evict());_image=null;_asset=null;super.dispose();}
  @override Widget build(BuildContext context){
    final a=_asset,color=widget.dark?Colors.white:pfInk;
    if(a==null)return Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
      if(_busy)const LinearProgressIndicator() else ...[Text(_error,style:TextStyle(color:color)),TextButton(onPressed:_get,child:const Text('Thử tải lại'))]]);
    if(a.mediaType.startsWith('image/')&&!a.attachment)return ConstrainedBox(constraints:const BoxConstraints(maxHeight:320),child:Image(image:_image!,fit:BoxFit.contain,semanticLabel:'Tài nguyên ảnh',errorBuilder:(_,error,stack)=>Text('Không thể hiển thị ảnh.',style:TextStyle(color:color))));
    if(a.mediaType=='text/plain'&&a.bytes.length<=256*1024)return Container(
      constraints:const BoxConstraints(maxHeight:280),padding:const EdgeInsets.all(12),color:widget.dark?const Color(0xFF263C5A):pfCanvas,
      child:SingleChildScrollView(child:SelectableText(utf8.decode(a.bytes),style:TextStyle(color:color))));
    return Text('${a.extension.toUpperCase()} · ${a.bytes.length} bytes. Đã nhận tài nguyên; xuất tệp ra thiết bị chưa hỗ trợ.',style:TextStyle(color:color));
  }
}
