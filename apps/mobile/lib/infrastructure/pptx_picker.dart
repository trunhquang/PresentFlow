import 'dart:typed_data';
import 'package:flutter/services.dart' as services;
import '../domain/pptx_import.dart';
import '../infrastructure/api.dart';

const pptxPickerChannel=services.MethodChannel('vn.presentflow/pptx_picker');
Future<Uint8List?> pickPptx()async{
  try{
    final data=await pptxPickerChannel.invokeMethod<Uint8List>('pickPptx');
    if(data==null)return null;
    if(data.length>pptxMaxBytes)throw const ApiFailure(413,'PAYLOAD_TOO_LARGE');
    if(data.isEmpty)throw const ApiFailure(422,'INVALID_INPUT');
    return data;
  }on services.PlatformException catch(e){
    if(e.code=='PAYLOAD_TOO_LARGE')throw const ApiFailure(413,'PAYLOAD_TOO_LARGE');
    if(e.code=='INVALID_INPUT')throw const ApiFailure(422,'INVALID_INPUT');
    throw const ApiFailure(503,'PICKER_UNAVAILABLE');
  }on services.MissingPluginException{
    throw const ApiFailure(503,'PICKER_UNAVAILABLE');
  }
}
