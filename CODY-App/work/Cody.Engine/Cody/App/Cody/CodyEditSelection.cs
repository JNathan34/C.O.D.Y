using System;
using System.Runtime.InteropServices;
using System.Text;

namespace HeyClicky.App.Cody;

// EM_GETSEL applies only to actual native edit controls, never a browser container.
internal static class CodyEditSelection
{
    internal static bool TryRead(nint window,int length,out int start,out int end)
    {
        start=end=0;
        if(window==0)return false;
        var name=new StringBuilder(128);GetClassName(window,name,name.Capacity);
        string control=name.ToString();
        if(!control.Equals("Edit",StringComparison.OrdinalIgnoreCase)&&
           !control.StartsWith("WindowsForms10.EDIT.",StringComparison.OrdinalIgnoreCase)&&
           !control.StartsWith("RichEdit",StringComparison.OrdinalIgnoreCase))return false;
        return ReadEditSelection(window,0xB0,out start,out end,2,300,out _)!=0&&start>=0&&end>=start&&end<=length;
    }
    [DllImport("user32.dll",CharSet=CharSet.Unicode)]private static extern int GetClassName(nint window,StringBuilder name,int capacity);
    [DllImport("user32.dll",EntryPoint="SendMessageTimeoutW")]private static extern nint ReadEditSelection(nint window,uint message,out int start,out int end,uint flags,uint timeout,out nint result);
}
