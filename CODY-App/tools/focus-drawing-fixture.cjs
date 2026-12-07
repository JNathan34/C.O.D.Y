'use strict';
const {runPowerShell}=require('../frontend/original-cody/src/control/windows');
// Only focus a HWND that still belongs to this test process. Electron's
// isFocused() can be true while Windows has refused the foreground request.
module.exports=async function focusDrawingFixture(window){
 const handle=window.getNativeWindowHandle().readBigUInt64LE().toString();
 await runPowerShell(`Add-Type -TypeDefinition @'
using System;using System.Runtime.InteropServices;using System.Threading;
public static class CodyOwnedDrawingFocus {
 [DllImport("user32.dll")]static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")]static extern uint GetWindowThreadProcessId(IntPtr w,out uint p);
 [DllImport("kernel32.dll")]static extern uint GetCurrentThreadId();
 [DllImport("user32.dll")]static extern bool AttachThreadInput(uint a,uint b,bool attach);
 [DllImport("user32.dll")]static extern bool SetForegroundWindow(IntPtr w);
 public static void Focus(IntPtr target,uint expected){
  uint pid,owner=GetWindowThreadProcessId(target,out pid);if(pid!=expected)throw new Exception("Fixture HWND owner changed");
  uint current=GetCurrentThreadId(),front=GetWindowThreadProcessId(GetForegroundWindow(),out pid);
  try{if(front!=current)AttachThreadInput(current,front,true);if(owner!=current&&owner!=front)AttachThreadInput(current,owner,true);SetForegroundWindow(target);Thread.Sleep(80);if(GetForegroundWindow()!=target)throw new Exception("Windows refused the drawing fixture foreground");}
  finally{if(owner!=current&&owner!=front)AttachThreadInput(current,owner,false);if(front!=current)AttachThreadInput(current,front,false);}
 }
}
'@
[CodyOwnedDrawingFocus]::Focus([IntPtr]${handle},${process.pid})`);
};
