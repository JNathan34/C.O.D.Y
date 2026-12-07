using System.Diagnostics;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text.Json;
using HeyClicky.App.Cody;

class Program
{
    static int checks;
    static void Check(bool ok,string name){if(!ok)throw new Exception(name);Console.WriteLine("PASS "+name);checks++;}
    [DllImport("user32.dll")]static extern bool SetForegroundWindow(nint window);
    [DllImport("user32.dll")]static extern nint GetForegroundWindow();
    [DllImport("user32.dll")]static extern uint GetWindowThreadProcessId(nint window,out int pid);
    [ComImport,Guid("E22AD333-B25F-460C-83D0-0581107395C9")]class AutomationClass{}
    [ComImport,Guid("30CBE57D-D9D0-452A-AB13-7AC5AC4825EE"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]interface Automation{
        void Slot0();void Slot1();void Slot2();[return:MarshalAs(UnmanagedType.IUnknown)]object FromHandle(nint window);
    }
    [STAThread]static void Main(string[] args)
    {
        foreach(var text in new[]{"type hello in Word","write something in my Word doc","put this into Microsoft Word","type in the open Word document","type hello in a word doc"})
            Check(CodyTextEntryIntent.Word(text),"Explicit Word destination: "+text);
        foreach(var text in new[]{"type the word hello","type hello in Notepad","write a story about words","type hello","type \"in Word\" in Notepad","type Word document into Notepad"})
            Check(!CodyTextEntryIntent.Word(text),"Preserve generic typing destination: "+text);
        foreach(var text in new[]{"spell check this message","Spellcheck that for me","proofread the selected text","fix my spelling","rewrite this message","could you please rephrase this","replace the selection"})
            Check(CodyTextEntryIntent.Replace(text),"Replacement intent: "+text);
        foreach(var text in new[]{"type hello","append hello","don't replace this message","write a story about spelling","type rewrite this into the search box"})
            Check(!CodyTextEntryIntent.Replace(text),"Preserve insertion intent: "+text);
        if(args.Contains("--windows")){
            ApplicationConfiguration.Initialize();
            using var chat=new Form{Text="CODY focus recovery test",Width=400,Height=160};
            chat.Shown+=async(_,_)=>{try{await Windows(chat);}catch(Exception error){Console.Error.WriteLine(error);Environment.ExitCode=1;}finally{chat.Close();}};
            Application.Run(chat);
        }
        Console.WriteLine($"{checks} text-target checks passed.");
    }
    static async Task Windows(Form chat)
    {
        string root=Path.GetFullPath(Path.Combine(AppContext.BaseDirectory,"../../../../../"));
        var type=typeof(CodyProofread);
        var flags=BindingFlags.Public|BindingFlags.NonPublic|BindingFlags.Static;
        object Call(string name,params object[] values)=>type.GetMethod(name,flags).Invoke(null,name=="RestoreFocusedField"&&values.Length==2?values.Append((object)CancellationToken.None).ToArray():values);
        using var fixture=Process.Start(new ProcessStartInfo("dotnet",'"'+Path.Combine(root,"tools/proofread-fixture/bin/Debug/net9.0-windows/Fixture.dll")+'"'){
            UseShellExecute=false,CreateNoWindow=true,RedirectStandardInput=true,RedirectStandardOutput=true,RedirectStandardError=true
        });
        try{
            await fixture.StandardOutput.ReadLineAsync().WaitAsync(TimeSpan.FromSeconds(10));
            async Task<JsonElement> Send(object message){await fixture.StandardInput.WriteLineAsync(JsonSerializer.Serialize(message));await fixture.StandardInput.FlushAsync();return JsonDocument.Parse(await fixture.StandardOutput.ReadLineAsync().WaitAsync(TimeSpan.FromSeconds(5))).RootElement.Clone();}
            var initial=await Send(new{command="set",text="keep helo tail",start=5,length=4});
            var automation=(Automation)new AutomationClass();
            object element=automation.FromHandle((nint)initial.GetProperty("field").GetInt64());
            object anchor=Call("Remember",element,(nint)initial.GetProperty("window").GetInt64(),fixture.Id);
            // Seed the same identity-only anchor as the production focus observer.
            // This lets the fixture test background replacement even when Windows
            // denies a test runner permission to become the foreground process.
            type.GetField("recent",flags).SetValue(null,anchor);
            GetWindowThreadProcessId(GetForegroundWindow(),out int owner);
            string id=await (Task<string>)Call("Capture",owner);
            Check(id!=null,"Capture a real Windows edit field");
            // Collapse the live selection after capture, as some apps do on blur.
            await Send(new{command="collapse"});
            string saved=await (Task<string>)Call("Capture",owner);
            Check(saved!=null,"Capture the saved field while CODY owns focus");
            var dictionary=(System.Collections.IDictionary)type.GetField("targets",flags).GetValue(null);
            object target=dictionary[saved];
            Check((int)target.GetType().GetProperty("Start").GetValue(target)==5&&(int)target.GetType().GetProperty("Length").GetValue(target)==4,"Original highlighted range survives focus loss");
            var state=await Send(new{command="get"});
            Check(state.GetProperty("text").GetString()=="keep helo tail","Target capture leaves existing text intact");
            Call("Write",target,"hello");
            state=await Send(new{command="get"});
            Check(state.GetProperty("text").GetString()=="keep hello tail","Replace only the highlighted text and preserve both surrounding sections");
            bool duplicateRefused=false;try{Call("Write",target,"hello");}catch(TargetInvocationException e)when(e.InnerException is InvalidOperationException){duplicateRefused=true;}
            Check(duplicateRefused,"A repeated stale write cannot duplicate corrected text");
            await Send(new{command="set",text="edited meanwhile"});
            bool refused=false;try{Call("Validate",target);}catch(TargetInvocationException e)when(e.InnerException is InvalidOperationException){refused=true;}
            Check(refused,"Refuse replacement when the draft changed");
            await Send(new{command="set",text="read only",@readonly=true});
            Check(await (Task<string>)Call("Capture",owner)==null,"Read-only fields cannot be captured");
            Check(await (Task<nint>)Call("RestoreFocusedField",(nint)0,true)==0,"Recovery refuses a read-only target");
            Check(await (Task<nint>)Call("RestoreFocusedField",(nint)1,true)==0,"Recovery refuses a different observed window");
            await Send(new{command="set",text="keep helo tail",start=5,length=4});
            anchor=Call("Remember",element,(nint)initial.GetProperty("window").GetInt64(),fixture.Id);
            type.GetField("recent",flags).SetValue(null,anchor);
            Call("Client",Environment.ProcessId);
            chat.Activate();SetForegroundWindow(chat.Handle);
            using var cancelled=new CancellationTokenSource();cancelled.Cancel();
            Check(await (Task<nint>)Call("RestoreFocusedField",(nint)0,true,cancelled.Token)==0,"Cancelled control cannot restore focus or selection");
            if(GetForegroundWindow()==chat.Handle){
                nint restored=await (Task<nint>)Call("RestoreFocusedField",(nint)0,true);
                Check(restored==(nint)initial.GetProperty("window").GetInt64(),"Recover the original field after CODY takes focus");
                state=await Send(new{command="get"});
                Check(state.GetProperty("focused").GetBoolean()&&state.GetProperty("start").GetInt32()==5&&state.GetProperty("length").GetInt32()==4,"Focus recovery restores the original highlighted range");
            }else Console.WriteLine("SKIP foreground handoff: Windows denied activation of the test chat window.");
        }finally{if(!fixture.HasExited){await fixture.StandardInput.WriteLineAsync("{\"command\":\"close\"}");await fixture.WaitForExitAsync().WaitAsync(TimeSpan.FromSeconds(5));}}
    }
}
