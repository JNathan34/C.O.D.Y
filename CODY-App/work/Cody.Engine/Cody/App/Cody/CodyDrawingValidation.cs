using System;
using System.Collections.Concurrent;
using System.Diagnostics;
using System.Threading;

namespace HeyClicky.App.Cody;

// Document state and element identity can take much longer than cached
// locations. Coalesce checks on separate MTAs so slow provider responses
// cannot queue up in front of geometry.
internal sealed class CodyDrawingValidation
{
    internal sealed record Snapshot(bool Active,string Status,long Stamp,long ReadMs)
    {
        internal double AgeMs=>Stopwatch.GetElapsedTime(Stamp).TotalMilliseconds;
    }
    private static readonly BlockingCollection<Action> work=new(64);
    private static readonly Lazy<Thread[]> workers=new(()=>
    {
        var threads=new Thread[2];
        for(int i=0;i<threads.Length;i++)
        {
            var thread=threads[i]=new Thread(()=>{foreach(var action in work.GetConsumingEnumerable())action();})
                {IsBackground=true,Name="CODY drawing validation "+i};
            thread.SetApartmentState(ApartmentState.MTA);thread.Start();
        }
        return threads;
    });
    private Snapshot current;
    private int pending;
    internal Snapshot Current=>Volatile.Read(ref current);
    internal bool Pending=>Volatile.Read(ref pending)!=0;
    internal Snapshot Seed(Func<(bool Active,string Status)> read)
    {
        long started=Stopwatch.GetTimestamp();var value=read();
        var result=new Snapshot(value.Active,value.Status,Stopwatch.GetTimestamp(),(long)Stopwatch.GetElapsedTime(started).TotalMilliseconds);
        Volatile.Write(ref current,result);return result;
    }
    internal void Refresh(Func<(bool Active,string Status)> read,Func<bool> valid,int intervalMs=16)
    {
        if(Current is {} snapshot&&snapshot.AgeMs<intervalMs||Interlocked.CompareExchange(ref pending,1,0)!=0)return;
        _=workers.Value;
        if(!work.TryAdd(()=>
        {
            try
            {
                if(!valid())return;
                long started=Stopwatch.GetTimestamp();var value=read();
                if(valid())Volatile.Write(ref current,new Snapshot(value.Active,value.Status,Stopwatch.GetTimestamp(),(long)Stopwatch.GetElapsedTime(started).TotalMilliseconds));
            }
            // A transient provider failure cannot prove a navigation. The
            // caller hides ink if the last successful check ages out.
            catch(Exception) { }
            finally{Volatile.Write(ref pending,0);}
        }))Volatile.Write(ref pending,0);
    }
}
