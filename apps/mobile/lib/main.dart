import 'package:material_ui/material_ui.dart';

void main() => runApp(const PresentFlowApp());

class PresentFlowApp extends StatelessWidget {
  const PresentFlowApp({super.key});
  @override
  Widget build(BuildContext context) {
    const primary = Color(0xFF2457D6);
    return MaterialApp(
      title: 'PresentFlow',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        useMaterial3: true,
        colorScheme: ColorScheme.fromSeed(seedColor: primary).copyWith(primary: primary),
        scaffoldBackgroundColor: const Color(0xFFF5F7FA),
      ),
      home: Scaffold(
        appBar: AppBar(title: const Text('PresentFlow')),
        body: SafeArea(
          child: Center(
            child: SingleChildScrollView(
              padding: const EdgeInsets.all(16),
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 600),
                child: Card(
                  color: Colors.white,
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12), side: const BorderSide(color: Color(0xFFD7DEE8))),
                  child: const Padding(
                    padding: EdgeInsets.all(24),
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text('FOCUS CLASSROOM · 001', style: TextStyle(color: primary, fontWeight: FontWeight.w700, fontSize: 12)),
                      SizedBox(height: 16),
                      Text('Không gian trình chiếu tương tác', style: TextStyle(fontSize: 28, height: 1.2, fontWeight: FontWeight.w700, color: Color(0xFF172033))),
                      SizedBox(height: 12),
                      Text('Mobile client đang ở giai đoạn nền tảng. Đăng nhập, tham gia lớp và xem slide sẽ được kết nối với API đã xác thực.', style: TextStyle(fontSize: 16, height: 1.5)),
                      SizedBox(height: 20),
                      Text('Chưa có phiên học trực tuyến', key: ValueKey('session-unavailable'), style: TextStyle(color: primary, fontWeight: FontWeight.w600)),
                    ]),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
