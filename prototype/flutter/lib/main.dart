import 'package:flutter/material.dart';

void main() => runApp(const PresentFlowApp());

const primary = Color(0xFF2457D6);
const stage = Color(0xFF13223B);
const canvas = Color(0xFFF5F7FA);
const ink = Color(0xFF172033);
const muted = Color(0xFF536176);
const line = Color(0xFFD7DEE8);
const good = Color(0xFF16794B);
const warning = Color(0xFF9A570B);

class PresentFlowApp extends StatelessWidget {
  const PresentFlowApp({super.key});
  @override
  Widget build(BuildContext context) => MaterialApp(
    title: 'PresentFlow',
    debugShowCheckedModeBanner: false,
    theme: ThemeData(
      useMaterial3: true,
      colorScheme: ColorScheme.fromSeed(seedColor: primary).copyWith(primary: primary, surface: Colors.white),
      scaffoldBackgroundColor: canvas,
      appBarTheme: const AppBarTheme(backgroundColor: Colors.white, foregroundColor: ink, elevation: 0),
      inputDecorationTheme: InputDecorationTheme(
        filled: true, fillColor: Colors.white,
        border: OutlineInputBorder(borderRadius: BorderRadius.circular(8)),
      ),
      filledButtonTheme: FilledButtonThemeData(style: FilledButton.styleFrom(
        minimumSize: const Size(44, 48), shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)))),
      outlinedButtonTheme: OutlinedButtonThemeData(style: OutlinedButton.styleFrom(
        minimumSize: const Size(44, 48), shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)))),
    ),
    home: const ClassroomPrototype(),
  );
}

class SlideData {
  String title, body, notes, template;
  SlideData(this.title, this.body, {this.notes = '', this.template = 'Nội dung'});
}
class QuestionData {
  final String text, actor;
  bool published = false;
  QuestionData(this.text, this.actor);
}
class RoomData {
  final String id, name;
  int current, run = 1, understand = 0, unclear = 0;
  final Set<int> released;
  final Map<String, int> answers = {};
  final Set<String> hands = {};
  final List<QuestionData> questions = [];
  String quiz = 'ready';
  bool published = false;
  RoomData(this.id, this.name, this.current, this.released);
}
class ScreenInfo {
  final String id, title;
  final IconData icon;
  const ScreenInfo(this.id, this.title, this.icon);
}
const screens = <ScreenInfo>[
  ScreenInfo('login', 'Đăng nhập', Icons.login),
  ScreenInfo('dashboard', 'Tổng quan', Icons.dashboard_outlined),
  ScreenInfo('rooms', 'Phòng học', Icons.meeting_room_outlined),
  ScreenInfo('create', 'Tạo bài giảng', Icons.add_box_outlined),
  ScreenInfo('editor', 'Soạn slide', Icons.edit_note),
  ScreenInfo('aiquiz', 'AI tạo quiz', Icons.auto_awesome_outlined),
  ScreenInfo('lobby', 'Mời tham gia', Icons.qr_code),
  ScreenInfo('presenter', 'Điều khiển live', Icons.slideshow),
  ScreenInfo('projector', 'Máy chiếu (preview)', Icons.cast),
  ScreenInfo('join', 'Tham gia phòng', Icons.group_add_outlined),
  ScreenInfo('live', 'Bài giảng live', Icons.live_tv),
  ScreenInfo('review', 'Xem lại slide', Icons.history),
  ScreenInfo('materials', 'Tài liệu & ghi chú', Icons.folder_open),
  ScreenInfo('quiz', 'Bài tập', Icons.quiz_outlined),
  ScreenInfo('questions', 'Hỏi đáp & tương tác', Icons.chat_bubble_outline),
  ScreenInfo('feedback', 'Phản hồi lớp', Icons.bar_chart),
  ScreenInfo('reports', 'Báo cáo', Icons.analytics_outlined),
  ScreenInfo('settings', 'Cài đặt', Icons.settings_outlined),
];

class ClassroomPrototype extends StatefulWidget {
  const ClassroomPrototype({super.key});
  @override
  State<ClassroomPrototype> createState() => _ClassroomPrototypeState();
}
class _ClassroomPrototypeState extends State<ClassroomPrototype> {
  late List<RoomData> rooms;
  late List<SlideData> slides;
  late RoomData room;
  String page = 'dashboard', actor = 'A', note = '', createMode = 'paste';
  String newRoom = '', joinCode = 'A1B2C3', joinName = '', questionInput = '';
  String paste = 'Giải thích vì sao hai người không thể mua cùng một ghế.';
  String topic = 'Kiểm soát đồng thời trong đặt vé', audience = 'Sinh viên năm 3';
  int slideCount = 6, edit = 3, local = 3, selected = -1, source = 3, correct = 1;
  bool following = true, offline = false, approved = false;
  bool aiFailed = false, miniCollapsed = false;
  String quizQuestion = 'Chỉ nhìn thấy ghế trống có nghĩa là đã giữ ghế?';
  List<String> options = ['Có', 'Không', 'Chưa đủ dữ liệu'];
  String explanation = 'Hệ thống phải xác nhận giữ ghế thành công.';

  @override
  void initState() { super.initState(); resetData(); }
  void resetData() {
    slides = [
      SlideData('Một ghế, hai người mua', 'Bài học 04 • Kiến trúc phần mềm', template: 'Tiêu đề'),
      SlideData('Nhìn thấy ghế trống', 'Trạng thái hiển thị không đồng nghĩa với quyền sở hữu.'),
      SlideData('Hai yêu cầu đồng thời', 'An và Bình cùng gửi yêu cầu giữ ghế A5.'),
      SlideData('Giữ ghế phải nguyên tử', 'Chỉ yêu cầu được hệ thống xác nhận thành công mới có quyền giữ ghế.', notes: 'Giải thích sự khác nhau giữa thấy ghế trống và giữ ghế thành công.'),
      SlideData('Kiểm tra nhanh', 'Chỉ nhìn thấy ghế trống có nghĩa là đã giữ ghế không?', template: 'Quiz'),
      SlideData('Tổng kết', 'Kiểm soát đồng thời giúp duy trì tính nhất quán.'),
    ];
    rooms = [RoomData('A1B2C3', 'Kiến trúc phần mềm', 3, {0,1,2,3}), RoomData('LAB002', 'Workshop sản phẩm', 0, {0})];
    room = rooms.first; page = 'dashboard'; actor = 'A'; note = ''; createMode = 'paste'; newRoom = '';
    edit = 3; local = 3; selected = -1; source = 3; correct = 1; offline = false; approved = false;
    following = true; aiFailed = false; miniCollapsed = false; questionInput = ''; joinCode = room.id;
    quizQuestion = 'Chỉ nhìn thấy ghế trống có nghĩa là đã giữ ghế?';
    options = ['Có', 'Không', 'Chưa đủ dữ liệu'];
    explanation = 'Hệ thống phải xác nhận giữ ghế thành công.';
  }
  void go(String id) => setState(() {
    page = id;
    if (id == 'live') { following = true; local = room.current; }
    if (id == 'review' && following) { following = false; local = room.current; }
    if (id == 'join') { joinCode = room.id; }
  });
  void toast(String message) => ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(message)));
  void move(int i) {
    if (offline || i < 0 || i >= slides.length) return;
    setState(() { room.current = i; room.released.add(i); if (following) local = i; });
  }
  void review(int i) {
    if (!room.released.contains(i)) return;
    setState(() { local = i; following = false; page = 'review'; });
  }
  void chooseRoom(RoomData r) => setState(() { room = r; local = r.current; selected = -1; following = true; });
  String get quizState => room.published ? 'Đã công bố' : room.quiz == 'open' ? 'Đang mở' : room.quiz == 'closed' ? 'Đã đóng · kết quả riêng' : 'Chưa mở';
  Future<void> confirm(String title, String body, VoidCallback action) async {
    final yes = await showDialog<bool>(context: context, builder: (ctx) => AlertDialog(
      title: Text(title), content: Text(body),
      actions: [TextButton(onPressed: () => Navigator.pop(ctx,false), child: const Text('Hủy')),
        FilledButton(onPressed: () => Navigator.pop(ctx,true), child: const Text('Xác nhận'))],
    ));
    if (yes == true && mounted) action();
  }
  Widget action(String text, VoidCallback? onPressed, {bool main = false, IconData? icon}) {
    final child = Row(mainAxisSize: MainAxisSize.min, children: [
      if (icon != null) ...[Icon(icon, size: 18), const SizedBox(width: 7)],
      Flexible(child: Text(text, textAlign: TextAlign.center)),
    ]);
    return main ? FilledButton(onPressed: onPressed, child: child) : OutlinedButton(onPressed: onPressed, child: child);
  }
  Widget actions(List<Widget> children) => Wrap(spacing: 8, runSpacing: 8, children: children);
  Widget block(String title, List<Widget> children, {bool private = false}) => Container(
    width: double.infinity, decoration: BoxDecoration(color: Colors.white, border: Border.all(color: line), borderRadius: BorderRadius.circular(12)),
    padding: const EdgeInsets.all(16), child: Material(type: MaterialType.transparency, child: Column(crossAxisAlignment: CrossAxisAlignment.start,
      children: [Text(title, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700)), const SizedBox(height: 10),
        if (private) const Padding(padding: EdgeInsets.only(bottom: 8), child: Text('Riêng giảng viên', style: TextStyle(color: muted, fontSize: 12))),
        for (int i = 0; i < children.length; i++) ...[if (i > 0) const SizedBox(height: 10), children[i]]])));
  Widget field(String label, String value, ValueChanged<String> change, {int lines = 1, bool obscure = false, Key? key}) => TextFormField(
    key: key, initialValue: value, onChanged: change, maxLines: lines, obscureText: obscure,
    decoration: InputDecoration(labelText: label, alignLabelWithHint: lines > 1),
  );
  Widget status(String text, {Color color = good}) => Container(
    padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 5),
    decoration: BoxDecoration(color: color.withOpacity(.10), borderRadius: BorderRadius.circular(99)),
    child: Text(text, style: TextStyle(color: color, fontSize: 12, fontWeight: FontWeight.w700)));
  Widget description(String s) => Text(s, style: const TextStyle(color: muted, fontSize: 14, height: 1.45));
  Widget stageView(int index, {bool mini = false}) {
    final s = slides[index];
    return AspectRatio(key: ValueKey('${mini ? "mini" : "stage"}-$index'), aspectRatio: 16 / 9, child: Container(
      decoration: BoxDecoration(color: stage, borderRadius: BorderRadius.circular(10)),
      padding: EdgeInsets.all(mini ? 10 : 18),
      child: LayoutBuilder(builder: (context, size) => Column(
        crossAxisAlignment: CrossAxisAlignment.start, mainAxisAlignment: MainAxisAlignment.center, children: [
          Text('BÀI 04  ·  SLIDE ${(index + 1).toString().padLeft(2,'0')}', style: TextStyle(fontSize: mini ? 9 : 11, color: const Color(0xFFA9C3FF), fontWeight: FontWeight.w700, letterSpacing: .6)),
          const SizedBox(height: 7),
          Flexible(child: Text(s.title, maxLines: mini ? 2 : 3, overflow: TextOverflow.ellipsis,
            style: TextStyle(fontSize: mini ? 14 : (size.maxWidth > 520 ? 32 : 23), color: Colors.white, fontWeight: FontWeight.w800, height: 1.12))),
          if (!mini) ...[const SizedBox(height: 8), Flexible(child: Text(s.body, maxLines: 4, overflow: TextOverflow.ellipsis,
            style: const TextStyle(color: Color(0xFFD7E4F8), fontSize: 14, height: 1.35)))],
        ],
      )),
    ));
  }
  Widget miniLive() => Container(
    width: double.infinity,
    decoration: BoxDecoration(color: Colors.white, border: Border.all(color: line), borderRadius: BorderRadius.circular(12)),
    padding: const EdgeInsets.all(10),
    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Row(children: [const Expanded(child: Text('Bài giảng đang live', style: TextStyle(fontWeight: FontWeight.w700))),
        IconButton(tooltip: miniCollapsed ? 'Mở Live thu nhỏ' : 'Thu gọn Live', onPressed: () => setState(() => miniCollapsed = !miniCollapsed),
          icon: Icon(miniCollapsed ? Icons.expand_more : Icons.expand_less))]),
      if (!miniCollapsed && MediaQuery.of(context).viewInsets.bottom == 0) Align(alignment: Alignment.centerLeft, child: ConstrainedBox(constraints: const BoxConstraints(maxWidth: 170), child: stageView(room.current, mini: true))),
      actions([status('LIVE · ${room.current+1}'), action('Về bài giảng', () => go('live'), main: true, icon: Icons.live_tv)])
    ]),
  );
  Widget slideList(String role) => Column(children: List.generate(slides.length, (i) {
    final locked = role == 'viewer' && !room.released.contains(i);
    final current = role == 'host' ? room.current : role == 'editor' ? edit : local;
    return ListTile(dense: true, contentPadding: EdgeInsets.zero, selected: current == i && !locked,
      leading: CircleAvatar(radius: 17, backgroundColor: locked ? canvas : const Color(0xFFE9EFFF),
        child: locked ? const Icon(Icons.lock_outline, size: 16, color: muted) : Text('${i+1}', style: const TextStyle(color: primary, fontSize: 12))),
      title: Text(locked ? 'Chưa công bố' : slides[i].title, maxLines: 2, overflow: TextOverflow.ellipsis),
      subtitle: role == 'host' ? Text(room.released.contains(i) ? 'Đã công bố' : 'Chưa công bố') : null,
      onTap: locked ? null : () { if (role == 'host') { move(i); } else if (role == 'editor') { setState(() => edit = i); } else { review(i); } });
  }));
  Widget bars({bool reveal = false}) => Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
    for (int i = 0; i < options.length; i++) Padding(padding: const EdgeInsets.only(bottom: 12), child: Column(
      crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text('${options[i]} · ${room.answers.values.where((v) => v == i).length}/${room.answers.length}'),
        const SizedBox(height: 6), LinearProgressIndicator(value: room.answers.isEmpty ? 0 : room.answers.values.where((v) => v == i).length / room.answers.length, minHeight: 8, borderRadius: BorderRadius.circular(8)),
      ])),
    if (reveal) ...[Text('Đáp án: ${options[correct]}', style: const TextStyle(fontWeight: FontWeight.bold)), Text(explanation)]
  ]);
  Widget quizControls() => block('Kiểm tra nhanh · lượt ${room.run}', [
    status(quizState, color: room.quiz == 'open' ? good : warning),
    Text('${room.answers.length} lượt nộp · thống kê riêng'),
    Text(quizQuestion),
    if (!approved) description('Quiz chưa được duyệt. Vào AI tạo quiz để kiểm tra và duyệt.'),
    actions([
      action('Mở quiz', approved && room.quiz == 'ready' && !offline ? () => setState(() => room.quiz = 'open') : null, main: true),
      action('Đóng quiz', room.quiz == 'open' && !offline ? () => confirm('Đóng quiz?', 'Không nhận bài mới sau khi đóng.', () => setState(() => room.quiz = 'closed')) : null),
      action('Công bố kết quả', room.quiz == 'closed' && !room.published && !offline ? () => confirm('Công bố kết quả?', 'Sinh viên và máy chiếu sẽ thấy đáp án.', () => setState(() => room.published = true)) : null),
    ]), bars(),
    action('Tạo lượt kiểm tra lại', room.quiz == 'closed' ? () => confirm('Tạo lượt mới?', 'Dữ liệu lượt cũ không được lưu lịch sử trong prototype.', () => setState(() {
      room.run++; room.quiz = 'ready'; room.published = false; room.answers.clear(); selected = -1;
    })) : null),
  ]);
  Widget reactions() => actions([
    action('Em hiểu', offline ? null : () => setState(() => room.understand++), icon: Icons.thumb_up_outlined),
    action('Chưa rõ', offline ? null : () => setState(() => room.unclear++), icon: Icons.help_outline),
    action(room.hands.contains(actor) ? 'Hạ tay' : 'Giơ tay', offline ? null : () => setState(() {
      if (!room.hands.add(actor)) room.hands.remove(actor);
    }), icon: Icons.front_hand_outlined),
    action('Ping', offline ? null : () {setState(() => room.unclear++); toast('Đã ping mẫu');}, icon: Icons.notifications_none),
  ]);
  List<Widget> content() {
    switch (page) {
      case 'login': return [
        block('Giảng viên', [description('Không nhập mật khẩu thật. Đây là prototype cục bộ.'),
          field('Email', 'teacher@example.test', (_) {}), field('Mật khẩu demo', 'demo1234', (_) {}, obscure: true),
          action('Vào workspace demo', () => go('dashboard'), main: true)]),
        block('Sinh viên', [description('Tham gia bằng mã phiên hoặc liên kết.'), action('Tham gia lớp', () => go('join'), main: true)])];
      case 'dashboard': return [
        block('Không gian giảng dạy', [description('Soạn bài, tạo phòng, trình chiếu và phản hồi lớp.'),
          actions([status('${rooms.length} phòng'), status('${slides.length} slide',color:primary), status(approved?'Quiz đã duyệt':'Quiz chưa duyệt',color:warning)]),
          action('Tạo bài giảng', () => go('create'), main: true, icon: Icons.add)]),
        block('Một ghế, hai người mua', [stageView(0), actions([action('Soạn slide', () => go('editor')), action('Điều khiển live', () => go('presenter'), main: true)])]),
        block('Phòng đang chọn', [Text(room.name), description('Mã ${room.id}'), action('Mời lớp tham gia', () => go('lobby'))])];
      case 'rooms': return [
        block('Tạo phòng', [field('Tên phòng',newRoom,(v)=>newRoom=v),
          action('Tạo phòng', () {
            if(newRoom.trim().isEmpty){toast('Nhập tên phòng');return;}
            setState((){ final r=RoomData('ROOM${rooms.length+1}',newRoom.trim(),0,{0}); rooms.add(r); room=r; local=0; newRoom=''; });
          },main:true)]),
        for(final r in rooms) block(r.name,[description('Mã ${r.id} · Slide ${r.current+1} · ${r.released.length} đã công bố'),
          actions([action(r==room?'Đang chọn':'Chọn phòng',()=>chooseRoom(r)),action('Mở lobby',(){chooseRoom(r);go('lobby');},main:true)])])];
      case 'create': return [
        block('Chọn nguồn nội dung', [
          actions([for(final m in ['paste','topic','pptx']) ChoiceChip(
            label: Text(m=='paste'?'Dán nội dung':m=='topic'?'Ý tưởng với AI':'Import PPTX'),
            selected: createMode==m, onSelected: (_) => setState(()=>createMode=m))]),
          if(createMode=='paste') ...[field('Nội dung',paste,(v)=>paste=v,lines:5),action('Tạo slide từ văn bản',(){if(paste.trim().isEmpty){toast('Nhập nội dung');return;}slides[0].body=paste;edit=0;go('editor');},main:true),
            action('AI rút gọn / chia ý (demo)',(){edit=0;go('editor');toast('Gợi ý mẫu, không gọi AI');})]
          else if(createMode=='topic') ...[field('Chủ đề',topic,(v)=>topic=v),field('Đối tượng',audience,(v)=>audience=v),
            DropdownButtonFormField<int>(value: slideCount, decoration: const InputDecoration(labelText:'Số slide'), items:[3,6,8].map((n)=>DropdownMenuItem(value:n,child:Text('$n'))).toList(),onChanged:(v)=>setState(()=>slideCount=v??6)),
            action('Tạo bản nháp mẫu',(){edit=0;go('editor');toast('Nạp bài mẫu; không gọi AI');},main:true)]
          else ...[description('Import PPTX mô phỏng; không đọc file thật, không cam kết giữ bố cục.'),action('Nạp mẫu PPTX',(){edit=0;go('editor');toast('Đã nạp dữ liệu mẫu');},main:true)],
          status('AI DEMO · không có provider',color:warning)])];
      case 'editor':
        final s=slides[edit];
        return [stageView(edit),block('Dàn ý', [slideList('editor'),action('+ Slide',()=>setState((){slides.add(SlideData('Slide mới','Nhập nội dung'));edit=slides.length-1;}))]),
          block('Chỉnh nội dung', [field('Tiêu đề',s.title,(v)=>s.title=v,key:ValueKey('title$edit')),
            field('Nội dung',s.body,(v)=>s.body=v,lines:4,key:ValueKey('body$edit')),
            field('Ghi chú riêng',s.notes,(v)=>s.notes=v,lines:3,key:ValueKey('notes$edit')),
            DropdownButtonFormField<String>(value:s.template,decoration:const InputDecoration(labelText:'Mẫu slide'),items:['Tiêu đề','Nội dung','Quiz'].map((x)=>DropdownMenuItem(value:x,child:Text(x))).toList(),onChanged:(v)=>setState(()=>s.template=v??'Nội dung')),
            action('Lưu chỉnh sửa',(){setState((){});toast('Đã lưu trong bộ nhớ demo');},main:true)]),
          block('Trợ lý soạn bài', [description('Gợi ý mẫu, giảng viên phải kiểm tra.'),
            action('Gợi ý viết lại',()=>confirm('Áp dụng gợi ý mẫu?','Không gọi mô hình thật.',(){setState(()=>s.body='Tóm tắt mẫu: ${s.body}');toast('Gợi ý mẫu đã áp dụng; mở lại editor để thấy trường cập nhật');})),
            action('AI tạo quiz',(){source=edit;go('aiquiz');},main:true),action('Trình chiếu',()=>go('lobby'))])];
      case 'aiquiz': return [
        block('Nguồn & bản nháp', [
          DropdownButtonFormField<int>(value:source,decoration:const InputDecoration(labelText:'Slide nguồn'),items:List.generate(slides.length,(i)=>DropdownMenuItem(value:i,child:Text('Slide ${i+1}'))),onChanged:(v)=>setState((){source=v??0;approved=false;})),
          stageView(source,mini:true),action('Tạo bản nháp mẫu từ slide',()=>setState((){approved=false;aiFailed=false;}),main:true),
          field('Câu hỏi',quizQuestion,(v){quizQuestion=v;approved=false;},lines:3),
          for(int i=0;i<options.length;i++) field('Lựa chọn ${i+1}',options[i],(v){options[i]=v;approved=false;}),
          DropdownButtonFormField<int>(value:correct,decoration:const InputDecoration(labelText:'Đáp án đúng'),items:List.generate(options.length,(i)=>DropdownMenuItem(value:i,child:Text('Lựa chọn ${i+1}'))),onChanged:(v)=>setState((){correct=v??0;approved=false;})),
          field('Giải thích',explanation,(v){explanation=v;approved=false;},lines:3),
          status(approved?'Đã duyệt':'Chưa duyệt',color:approved?good:warning),
          actions([action('Lưu bản nháp',(){setState(()=>approved=false);toast('Đã lưu nháp mẫu');}),action('Duyệt quiz',(){if(quizQuestion.trim().isEmpty||explanation.trim().isEmpty||options.any((x)=>x.trim().isEmpty)){toast('Cần điền đủ nội dung');return;}setState(()=>approved=true);toast('Đã duyệt bản mẫu');},main:true)]),
          action('Mô phỏng lỗi AI',()=>setState(()=>aiFailed=true)),
          if(aiFailed) description('Lỗi provider mô phỏng. Nội dung nháp vẫn giữ nguyên.'),
          action('Điều khiển live',()=>go('presenter'))])];
      case 'lobby': return [
        block('Mã tham gia', [Text(room.id,style:const TextStyle(fontSize:36,fontWeight:FontWeight.w800,letterSpacing:3)),description('QR/link thật sẽ triển khai sau; đây là mã phòng cục bộ.'),action('Thử vào lớp',()=>go('join')),action('Điều khiển live',()=>go('presenter'),main:true)]),
        block('Màn hình máy chiếu', [description('Preview read-only; máy chiếu chính thức là giao diện web riêng.'),action('Xem máy chiếu',()=>go('projector'))])];
      case 'presenter': return [status('LIVE · Slide ${room.current+1}'),stageView(room.current),
        actions([action('‹ Trước',room.current>0?()=>move(room.current-1):null),action('Tiếp ›',room.current<slides.length-1?()=>move(room.current+1):null,main:true),action('Mời lớp',()=>go('lobby'))]),
        block('Slide kế tiếp', [if(room.current<slides.length-1)stageView(room.current+1,mini:true)else description('Hết bài giảng')],private:true),
        block('Ghi chú', [Text(slides[room.current].notes.isEmpty?'Chưa có ghi chú':slides[room.current].notes)],private:true),
        quizControls(),block('Dàn ý', [slideList('host')]),action('Xem phản hồi lớp',()=>go('feedback'),main:true)];
      case 'join': return [block('Nhập mã phiên', [field('Mã phòng',joinCode,(v)=>joinCode=v),field('Tên hiển thị',joinName,(v)=>joinName=v),
        DropdownButtonFormField<String>(value:actor,decoration:const InputDecoration(labelText:'Danh tính mẫu'),items:['A','B'].map((a)=>DropdownMenuItem(value:a,child:Text('Sinh viên $a'))).toList(),onChanged:(v)=>setState(()=>actor=v??'A')),
        action('Tham gia',(){final match=rooms.where((r)=>r.id==joinCode.trim().toUpperCase());if(match.isEmpty){toast('Không tìm thấy phòng');return;}chooseRoom(match.first);go('live');},main:true)])];
      case 'live': return [status(offline?'Offline demo':'LIVE · ${room.current+1}',color:offline?warning:good),stageView(room.current),
        if(room.published)block('Kết quả đã công bố',[bars(reveal:true)]),
        actions([action('Xem lại',()=>go('review')),action('Bài tập',()=>go('quiz'),main:true),action('Tài liệu',()=>go('materials')),action('Đặt câu hỏi',()=>go('questions'))]),
        block('Phản hồi nhanh',[reactions()]),block('Slide đã công bố',[slideList('viewer')])];
      case 'review':
        final prior=room.released.where((i)=>i<local).toList()..sort();final next=room.released.where((i)=>i>local).toList()..sort();
        return [status('Review · Slide ${local+1}',color:primary),stageView(local),
          actions([action('‹ Slide trước',prior.isEmpty?null:()=>review(prior.last)),action('Slide tiếp ›',next.isEmpty?null:()=>review(next.first),main:true)]),
          block('Slide đã công bố',[slideList('viewer')]),block('Ghi chú cá nhân',[field('Ghi chú',note,(v)=>note=v,lines:4),action('Lưu ghi chú demo',()=>toast('Ghi chú được giữ trong bộ nhớ demo')),action('Bài tập',()=>go('quiz'),main:true)])];
      case 'materials': return [block('Tài liệu đã mở khóa',[slideList('viewer'),description('PDF và tải tài nguyên có kiểm tra quyền chưa triển khai.')]),block('Ghi chú cá nhân',[field('Ghi chú',note,(v)=>note=v,lines:5),action('Lưu ghi chú demo',()=>toast('Đã giữ trong bộ nhớ'))])];
      case 'quiz': return [block('Kiểm tra hiểu bài',[
        status(quizState,color:room.quiz=='open'?good:warning),
        if(room.published)bars(reveal:true)else if(room.quiz=='ready')description('Giảng viên chưa mở quiz.')else if(room.quiz=='closed')description('Đã đóng quiz. Chờ công bố.')else if(room.answers.containsKey(actor))description('Đã nộp trong mô phỏng. Chờ kết quả.')else ...[
          Text(quizQuestion,style:const TextStyle(fontWeight:FontWeight.w700)),
          for(int i=0;i<options.length;i++) OutlinedButton(onPressed:offline?null:()=>setState(()=>selected=i),style:OutlinedButton.styleFrom(backgroundColor:selected==i?const Color(0xFFE9EFFF):Colors.white,side:BorderSide(color:selected==i?primary:line)),child:Align(alignment:Alignment.centerLeft,child:Text('${String.fromCharCode(65+i)}. ${options[i]}'))),
          action('Nộp bài',selected<0||offline?null:(){if(room.quiz=='open'&&!room.answers.containsKey(actor)){setState(()=>room.answers[actor]=selected);toast('Đã nộp trong mô phỏng');}},main:true)
        ]])];
      case 'questions':return [block('Gửi riêng giảng viên',[field('Câu hỏi',questionInput,(v)=>questionInput=v,lines:4),
        action('Gửi câu hỏi',offline?null:(){if(questionInput.trim().isEmpty){toast('Nhập câu hỏi');return;}setState((){room.questions.add(QuestionData(questionInput.trim(),actor));questionInput='';});toast('Đã gửi riêng');},main:true),reactions()]),
        block('Câu hỏi công khai',[if(room.questions.every((q)=>!q.published))description('Chưa có câu hỏi công khai.'),for(final q in room.questions.where((q)=>q.published))Text(q.text)])];
      case 'feedback':return [block('Phản hồi lớp',[actions([status('Hiểu ${room.understand}'),status('Chưa rõ ${room.unclear}',color:warning),status('Giơ tay ${room.hands.length}',color:primary)]),description('Dùng phản hồi để giải thích lại hoặc kiểm tra lại.')]),quizControls(),
        block('Câu hỏi riêng',[if(room.questions.isEmpty)description('Chưa có câu hỏi.'),for(final q in room.questions)...[Text('SV ${q.actor} · ${q.text}'),status(q.published?'Công khai':'Riêng tư',color:q.published?good:muted),action(q.published?'Ẩn':'Công bố',()=>setState(()=>q.published=!q.published))]]),action('Về điều khiển',()=>go('presenter'))];
      case 'reports':return [block('Thống kê phiên mẫu',[Text('${room.released.length} slide đã công bố',style:const TextStyle(fontSize:20,fontWeight:FontWeight.bold)),Text('${room.answers.length} lượt nộp · ${room.questions.length} câu hỏi'),description('Dữ liệu cục bộ, không phải kết quả học thật.')]),block('Quiz · lượt ${room.run}',[bars()])];
      case 'settings':return [block('Trạng thái prototype',[status(offline?'Offline demo':'Kết nối demo',color:offline?warning:good),
        action(offline?'Kết nối lại':'Mô phỏng mất kết nối',()=>setState(()=>offline=!offline)),
        DropdownButtonFormField<String>(value:actor,decoration:const InputDecoration(labelText:'Danh tính mẫu'),items:['A','B'].map((a)=>DropdownMenuItem(value:a,child:Text('Sinh viên $a'))).toList(),onChanged:(v)=>setState((){actor=v??'A';selected=-1;})),
        action('Đặt lại dữ liệu mẫu',()=>confirm('Đặt lại?', 'Xóa dữ liệu trong bộ nhớ prototype.',()=>setState(resetData))),
        description('Không có xác thực, backend, AI hoặc kết nối chéo thiết bị.')])];
      default:return [description('Màn hình preview')];
    }
  }
  @override
  Widget build(BuildContext context) {
    if(page=='projector')return Scaffold(backgroundColor:stage,body:SafeArea(child:Center(child:SingleChildScrollView(padding:const EdgeInsets.all(16),child:ConstrainedBox(constraints:const BoxConstraints(maxWidth:1000),child:Column(children:[
      const Text('PresentFlow · PROJECTOR PREVIEW',style:TextStyle(color:Colors.white,fontSize:13)),
      const SizedBox(height:12),stageView(room.current),if(room.published)...[const SizedBox(height:12),block('Kết quả đã công bố',[bars(reveal:true)])],
      const SizedBox(height:12),Text('Mã tham gia: ${room.id}',style:const TextStyle(color:Colors.white)),
      TextButton(onPressed:()=>go('presenter'),child:const Text('Thoát preview demo',style:TextStyle(color:Color(0xFFBCD1FF))))]))))));
    final info=screens.firstWhere((s)=>s.id==page);
    final bottom=['dashboard','live','review','quiz','questions'];
    final idx=bottom.indexOf(page);
    return Scaffold(
      appBar:AppBar(title:Text(info.title,style:const TextStyle(fontWeight:FontWeight.w700)),actions:[
        IconButton(tooltip:'Cài đặt demo',onPressed:()=>go('settings'),icon:const Icon(Icons.settings_outlined))]),
      drawer:Drawer(child:SafeArea(child:ListView(padding:const EdgeInsets.all(8),children:[
        const Padding(padding:EdgeInsets.all(16),child:Text('PresentFlow\nFOCUS CLASSROOM',style:TextStyle(color:primary,fontSize:20,fontWeight:FontWeight.w800))),
        const Text('Danh mục prototype · đổi vai trò để review',style:TextStyle(color:muted,fontSize:12)),
        for(final s in screens)ListTile(leading:Icon(s.icon),title:Text(s.title),selected:s.id==page,onTap:(){Navigator.pop(context);go(s.id);})]))),
      body:SafeArea(child:Column(children:[
        Container(width:double.infinity,padding:const EdgeInsets.symmetric(horizontal:12,vertical:7),color:const Color(0xFFFFF3DE),
          child:const Text('PROTOTYPE · Dữ liệu mẫu · Không AI/backend thật',style:TextStyle(color:warning,fontSize:12))),
        Padding(padding:const EdgeInsets.fromLTRB(12,10,12,0),child:actions([status(room.name,color:primary),status('SV $actor',color:muted),status(offline?'Offline':'Kết nối demo',color:offline?warning:good)])),
        if (['review','materials','quiz','questions'].contains(page)) Padding(padding: const EdgeInsets.fromLTRB(12,8,12,0), child: miniLive()),
        Expanded(child:SingleChildScrollView(key:ValueKey(page),padding:const EdgeInsets.all(12),child:Center(child:ConstrainedBox(constraints:const BoxConstraints(maxWidth:720),child:Column(
          crossAxisAlignment:CrossAxisAlignment.stretch,children:[for(final child in content())... [child,const SizedBox(height:12)]])))))])),
      bottomNavigationBar:MediaQuery.of(context).viewInsets.bottom > 0 ? null : NavigationBar(selectedIndex:idx<0?0:idx,onDestinationSelected:(i)=>go(bottom[i]),labelBehavior:NavigationDestinationLabelBehavior.alwaysShow,destinations:const[
        NavigationDestination(icon:Icon(Icons.dashboard_outlined),label:'Tổng quan'),
        NavigationDestination(icon:Icon(Icons.live_tv),label:'Live'),
        NavigationDestination(icon:Icon(Icons.history),label:'Xem lại'),
        NavigationDestination(icon:Icon(Icons.quiz_outlined),label:'Quiz'),
        NavigationDestination(icon:Icon(Icons.chat_bubble_outline),label:'Hỏi đáp')]),
    );
  }
}