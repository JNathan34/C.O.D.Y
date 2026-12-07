'use strict';
const {runPowerShell}=require('../frontend/original-cody/src/control/windows');
module.exports=async function wheelFixture({window,title,x,y}){
 if(!/^\d+$/.test(window)||!/^CODY Firefox drawing fixture \d+$/.test(title))throw Error('Owned Firefox fixture required');
 await runPowerShell(`Add-Type -TypeDefinition @'
using System;using System.Text;using System.Runtime.InteropServices;using System.Threading;
public static class CodyDrawingWheelFixture {
 [StructLayout(LayoutKind.Sequential)]struct Point {public int X,Y;}
 [StructLayout(LayoutKind.Sequential)]struct Mouse {public int X,Y;public uint Data,Flags,Time;public UIntPtr Extra;}
 [StructLayout(LayoutKind.Sequential)]struct Input {public uint Type;public Mouse Mouse;}
 [DllImport("user32.dll")]static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll",CharSet=CharSet.Unicode)]static extern int GetWindowText(IntPtr w,StringBuilder s,int n);
 [DllImport("user32.dll")]static extern bool GetCursorPos(out Point point);
 [DllImport("user32.dll")]static extern bool SetCursorPos(int x,int y);
 [DllImport("user32.dll")]static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
 [DllImport("user32.dll")]static extern uint SendInput(uint count,Input[] input,int size);
 public static void Scroll(IntPtr window,string prefix,int x,int y){
  var name=new StringBuilder(300);GetWindowText(window,name,300);
  if(!name.ToString().StartsWith(prefix,StringComparison.Ordinal))throw new Exception("Fixture HWND changed");
  var dpi=SetThreadDpiAwarenessContext(new IntPtr(-4));Point previous;GetCursorPos(out previous);
  try{
   if(GetForegroundWindow()!=window)throw new Exception("Fixture is inactive");SetCursorPos(x,y);
   for(int cycle=0;cycle<5;cycle++)foreach(int delta in new[]{-120,120}){
    for(int i=0;i<1;i++){
     if(GetForegroundWindow()!=window)throw new Exception("Fixture lost foreground during wheel input");
     var inputs=new[]{new Input{Mouse=new Mouse{Flags=0x800,Data=unchecked((uint)delta)}}};
     if(SendInput(1,inputs,Marshal.SizeOf(typeof(Input)))!=1)throw new Exception("Windows refused fixture wheel input");Thread.Sleep(18);
    }
    Thread.Sleep(delta<0?320:430);
   }
  }finally{SetCursorPos(previous.X,previous.Y);SetThreadDpiAwarenessContext(dpi);}
 }
}
'@
[CodyDrawingWheelFixture]::Scroll([IntPtr]${window},'${title}',${Math.round(x)},${Math.round(y)})`,{timeout:20000});
};
