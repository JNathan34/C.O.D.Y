using System;
using System.Runtime.InteropServices;

namespace HeyClicky.App.Cody;

// IAccessible2 IDs identify the underlying object across fresh COM proxies.
// Names, URLs and rectangles are deliberately not used as object identity.
internal static class CodyAccessibleIdentity
{
    private static readonly Guid ServiceProvider=new("6D5140C1-7436-11CE-8034-00AA006009FA");
    private static readonly Guid Accessible=new("618736E0-3C3D-11CF-810C-00AA00389B71");
    private static readonly Guid Accessible2=new("E89F726E-C4F4-4C19-BB19-B647D7FA8478");
    internal static byte[] Read(object provider,int child)
    {
        if(!OperatingSystem.IsWindows()||!Marshal.IsComObject(provider))return null;
        nint unknown=0,service=0,accessible=0;
        try
        {
            unknown=Marshal.GetIUnknownForObject(provider);
            Guid serviceId=ServiceProvider;
            if(Marshal.QueryInterface(unknown,ref serviceId,out service)<0)return null;
            nint table=Marshal.ReadIntPtr(service);
            var query=Marshal.GetDelegateForFunctionPointer<QueryService>(Marshal.ReadIntPtr(table,3*IntPtr.Size));
            Guid requested=Accessible2,source=Accessible;
            if(query(service,ref source,ref requested,out accessible)<0||accessible==0)return null;
            table=Marshal.ReadIntPtr(accessible);
            // IUnknown (3) + IDispatch (4) + IAccessible (21), followed by
            // 13 IA2 methods: uniqueID and windowHandle occupy slots 41/42.
            var readId=Marshal.GetDelegateForFunctionPointer<ReadId>(Marshal.ReadIntPtr(table,41*IntPtr.Size));
            var readWindow=Marshal.GetDelegateForFunctionPointer<ReadWindow>(Marshal.ReadIntPtr(table,42*IntPtr.Size));
            if(readId(accessible,out int id)!=0||id==0||readWindow(accessible,out nint window)!=0||window==0)return null;
            var bytes=new byte[20];bytes[0]=73;bytes[1]=65;bytes[2]=50;
            BitConverter.TryWriteBytes(bytes.AsSpan(4,8),(long)window);
            BitConverter.TryWriteBytes(bytes.AsSpan(12,4),id);
            BitConverter.TryWriteBytes(bytes.AsSpan(16,4),child);
            return bytes;
        }
        catch(COMException) { return null; }
        finally { if(accessible!=0)Marshal.Release(accessible);if(service!=0)Marshal.Release(service);if(unknown!=0)Marshal.Release(unknown); }
    }
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] private delegate int QueryService(nint self,ref Guid service,ref Guid iid,out nint result);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] private delegate int ReadId(nint self,out int id);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] private delegate int ReadWindow(nint self,out nint window);
}
