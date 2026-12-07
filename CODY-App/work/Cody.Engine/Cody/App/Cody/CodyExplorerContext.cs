using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

namespace HeyClicky.App.Cody;

internal sealed class CodyExplorerContext
{
    private readonly nint window;
    private readonly object browser;
    internal string Location { get; }

    private CodyExplorerContext(nint window,object browser,string location)
    { this.window=window;this.browser=browser;Location=location; }

    internal string Read()
    {
        try
        {
            dynamic view=browser;
            return (nint)(long)view.HWND==window?Folder(view):null;
        }
        catch(COMException) { return null; }
    }

    // Keep the exact Shell browser for this captured view. Creating a Shell
    // connection and enumerating every Explorer window belongs to acquisition,
    // not the high-frequency geometry loop. Its live folder is still checked
    // on every read, so navigation does not inherit the previous folder's ink.
    internal static CodyExplorerContext Capture(nint window)
    {
        dynamic shell=null,windows=null;
        object selected=null;
        try
        {
            shell=Activator.CreateInstance(Type.GetTypeFromProgID("Shell.Application"));
            windows=shell.Windows();
            var locations=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            for(int i=0;i<(int)windows.Count;i++)
            {
                dynamic browser=null;
                try
                {
                    browser=windows.Item(i);
                    if((nint)(long)browser.HWND!=window)continue;
                    string location=Folder(browser);
                    if(string.IsNullOrWhiteSpace(location))continue;
                    locations.Add(location);
                    if(selected==null){selected=browser;browser=null;}
                }
                catch(COMException) { }
                finally { Release(browser); }
            }
            // Never guess which folder owns an ambiguous shared window.
            if(locations.Count!=1)return null;
            var context=new CodyExplorerContext(window,selected,System.Linq.Enumerable.First(locations));
            selected=null;return context;
        }
        catch(COMException) { return null; }
        finally { Release(selected);Release(windows);Release(shell); }
    }
    private static string Folder(dynamic browser)
    {
        dynamic document=null,folder=null,item=null;
        try { document=browser.Document;folder=document.Folder;item=folder.Self;return item.Path; }
        finally { Release(item);Release(folder);Release(document); }
    }
    private static void Release(object value){if(value!=null&&Marshal.IsComObject(value))Marshal.ReleaseComObject(value);}
}
