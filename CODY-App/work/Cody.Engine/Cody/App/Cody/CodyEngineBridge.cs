using System;
using System.IO;
using System.IO.Pipes;
using System.Linq;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using HeyClicky.Core.Browser;
using HeyClicky.Core.Voice;
using HeyClicky.Platform.Audio;
using Microsoft.UI.Dispatching;

namespace HeyClicky.App.Cody;

// Local, same-Windows-user IPC. Account credentials stay inside the original engine.
public static class CodyEngineBridge
{
    public static bool EngineMode => Program.Args.Contains("--cody-engine");
    public static bool AutomaticUpdatesEnabled => false;
    public static bool IsRunning { get; private set; }
    internal static bool MicrophoneMuted { get; private set; }
    internal static readonly CodyConsent Consent=new();
    private static AppHost host;
    private static System.Collections.Generic.Dictionary<HeyClicky.Drawing.ScreenDrawingCanvas, string> voiceDrawingBaseline;
    private static CodyEscapeTakeBack escapeCancellation;
    private static CodyDictationShortcuts dictationShortcuts;
    private static volatile bool escapeWork;
    internal static bool EscapeCancellationAvailable=>escapeCancellation!=null;
    internal static void CancelCurrent(){
        voiceStartGeneration++;
        voiceEnding=false;
        textStartGeneration++;
        CodyIndependentInput.End();
        string target=CodyJobReports.CancellationTarget(host,host.ClickyDrive?.CodyOwningThread,turn,host.ClickyDrive?.ClaimsEscape!=true&&host.Services.Companion.State==VoiceState.Idle);
        if(target!=null)_=StopTask(target,turn);
        host.ClickyDrive?.HandleEscape();
        CodyProofread.Cancel();CodyWordPlan.Cancel();StopSpeech();host.Services.Companion.Cancel();
        Emit("operation-cancelled",new{taskId=target,turn});
        escapeWork=false;
    }
    private static async Task StopTask(string task, string ownerTurn){try{await host.Real.Agents.StopAsync(task);}catch(Exception error){Log.Warn("cody-cancel","Could not stop task: "+error.Message);Emit("failure",new{Code="task_stop_failed",Message="Cody could not confirm that the task stopped. Use its Stop button.",turn=ownerTurn});}}

    private static StreamWriter output;
    private static readonly SemaphoreSlim writes = new(1, 1);
    private static string turn = "";
    private static readonly AsyncLocal<string> companionTurn = new();
    private static string CompanionEventTurn => companionTurn.Value ?? turn;
    private static string wakeAudioTurn;
    private static int voiceStartGeneration;
    private static int textStartGeneration;
    private static CancellationTokenSource speechCancellation;
    private static bool customSpeech;
    private static bool cachedSpeaking;
    private static volatile bool speechSubtitlesEnabled;
    private static CodySpeechSubtitles subtitlePlayback;
    private static int cachedPlaybacks;
    private static bool zoomFixture;
    private static bool voiceEnding;
    private static bool voiceControlStopped;
    private static bool utilityOnly;
    private static string lastTranscript;
    private static string routedUtility;
    private static TaskCompletionSource<bool> utilityDecision;
    private static DispatcherQueueTimer meter;
    private static string RecognitionLanguage="en";
    private static string RecognitionLanguagePath => Path.Combine(CodyPaths.StateRoot,"recognition-language.txt");

    private static void ConfigureRecognition(string language,bool save)
    {
        if(language!="en"&&language!="multi")throw new ArgumentException("Choose English or Automatic recognition.");
        RecognitionLanguage=language;
        host.Real.Core.Settings.Update(settings=>{
            settings.DictationLanguageCode=language;settings.DictationSpecificLanguageCode="en";
            settings.DictationCustomWords??=new System.Collections.Generic.List<string>();
            foreach(string word in new[]{"Plex","Overseerr","Discord","Discord call","Discord voice channel","CPU","GPU","RAM","Wi-Fi","Plezy","C.O.D.Y.","Derby","weather"})
                if(settings.DictationCustomWords.Count<100&&!settings.DictationCustomWords.Contains(word,StringComparer.OrdinalIgnoreCase))settings.DictationCustomWords.Add(word);
        });
        if(save)File.WriteAllText(RecognitionLanguagePath,language);
    }

    public static void Start(AppHost app)
    {
        if (!EngineMode || IsRunning) return;
        host = app;
        WindowsBrowserPreference.Initialize(CodyPaths.StateRoot);
        MicrophoneMuted=File.Exists(Path.Combine(CodyPaths.StateRoot,"microphone-muted"));
        if(Program.Args.Contains("--verify-control-handoff")){
            string report=Path.GetFullPath(Path.Combine(AppContext.BaseDirectory,"../../reports/control-handoff-live.txt"));
            try{
                using var writer=new StringWriter();var previous=Console.Out;Console.SetOut(writer);
                try{var fixture=System.Reflection.Assembly.LoadFrom(Path.GetFullPath(Path.Combine(AppContext.BaseDirectory,"../../tools/control-handoff-tests/bin/Debug/net9.0-windows10.0.22621.0/ControlHandoffTests.dll")));fixture.EntryPoint.Invoke(null,new object[]{new[]{"--firefox"}});}
                finally{Console.SetOut(previous);File.WriteAllText(report,writer.ToString());}
            }catch(Exception error){File.AppendAllText(report,"FAIL: "+error.GetBaseException());}
        }
        CodyPermissions.Load(Path.Combine(CodyPaths.StateRoot,"permissions.json"));Consent.Policy=CodyPermissions.Decision;
        string language=File.Exists(RecognitionLanguagePath)?File.ReadAllText(RecognitionLanguagePath).Trim():"en";
        ConfigureRecognition(language=="multi"?"multi":"en",false);
        IsRunning = true;
        CodyProofread.Start();
        CodyDrawingOwner.Start();
        CodyDriveVisuals.Start(host.DispatcherQueue);
        CodyModelZoom.Start(host.Real.Canvas,()=>host.Real.DrawingCanvases,()=>host.Real.Canvas);
        CodyJobReports.Bind(host,()=>turn);
        try{escapeCancellation=new CodyEscapeTakeBack(()=>host.DispatcherQueue.TryEnqueue(CancelCurrent),()=>CodyMouseGuard.Active||escapeWork);}catch(Exception error){Log.Warn("cody-cancel","Esc listener unavailable: "+error.Message);}
        Consent.Changed+=requests=>Emit("computer-approvals",requests);
        host.NotchUi.EnterEngineMode();
        host.Services.Shortcuts.Stop();
        try{dictationShortcuts=new CodyDictationShortcuts(host.Real.Dictation);}catch(Exception error){Log.Warn("cody-dictation",error.Message); }
        var session = (CompanionSession)host.Services.Companion;
        session.UseSubtitlesWithoutAudio = UseSubtitlesWithoutAudio;
        session.FormatChatReplyForSpeech = CodyCommunication.ChatReplyForSpeech;
        subtitlePlayback = new CodySpeechSubtitles(host.Services.Audio, PublishPlaybackSubtitle);
        session.SpeechSubtitle += PublishSpeechSubtitle;
        session.SpeechInterrupted += ClearSpeechSubtitles;
        session.TurnProgress += label => Emit("turn-progress", new { label, turn = CompanionEventTurn });
        session.StateChanged += (_, _) => {
            string owner = CompanionEventTurn;
            if(owner != turn) return;
            if(session.State!=VoiceState.Listening)CodyVoiceActivity.End();
            Emit("phase", new { state = session.State.ToString(), turn = owner });
        };
        session.UserTranscriptUpdated += (_, text) => {
            string owner = CompanionEventTurn;
            if(owner != turn) return;
            lastTranscript = text; CodyDrawingScope.ForRequest(text); Emit("transcript", new { text, turn = owner });
        };
        session.ResponseTextUpdated += (_, text) => Emit("response", new { text, turn = CompanionEventTurn });
        session.Failed += (_, error) => Emit("failure", new { error.Code, error.Message, turn = CompanionEventTurn });
        meter = host.DispatcherQueue.CreateTimer();
        meter.Interval = TimeSpan.FromMilliseconds(100);
        int consentTicks=0;
        bool? captureUi=null;
        meter.Tick += (_, _) => {
            if (speechSubtitlesEnabled) subtitlePlayback.Tick();
            CodyDrawingControls.Tick(host);
            if(CodyIndependentInput.Active)CodyMouseGuard.Pulse();
            escapeWork=CodyIndependentInput.Active||host.ClickyDrive?.ClaimsEscape==true||session.State!=VoiceState.Idle||host.Real.Agents.Tasks.Any(task=>task.Status is AgentTaskStatus.Starting or AgentTaskStatus.Running or AgentTaskStatus.WaitingForUser);
            bool yielding=HeyClicky.Platform.Win32.ScreenCaptureYield.IsYielding;
            if(captureUi!=yielding){captureUi=yielding;Emit("screen-capture-ui",new{active=yielding});}
            float level=session.State==VoiceState.Listening
                ? (wakeAudioTurn==turn?CodyVoiceActivity.StreamLevel:host.Services.Microphone.Level)
                : host.Services.Audio.Level;
            CodyCursorVisuals.Tick(cachedSpeaking?VoiceState.Responding:session.State,level);
            Emit("meter", new { dictationActive=host.Real.Dictation.IsSessionActive,voiceActive=CodyVoiceActivity.Speaking,wakeSpeechHeard=wakeAudioTurn==turn&&CodyVoiceActivity.StreamHeardSpeech,level,state=session.State.ToString() });
            if(++consentTicks%10==0){host.ClickyDriveConsent?.SyncCodyApprovals();Consent.Sweep();CodyBrowserSetup.Tick();}
            if(consentTicks%5==0){CodyJobReports.Tick(host);CodyModelZoom.Refresh();CodyOverlayOrder.Refresh();}
        };
        CodyOverlayOrder.Start(host.DispatcherQueue);
        meter.Start();
        _ = Task.Run(Listen);
        Log.Info("cody-engine", "same-user named pipe ready; C.O.D.Y. owns the visible interface");
    }

    private static async Task Listen()
    {
        while (IsRunning)
        {
            try
            {
                using var pipe = new NamedPipeServerStream(CodyPaths.PipeName, PipeDirection.InOut, 1,
                    PipeTransmissionMode.Byte, PipeOptions.Asynchronous | PipeOptions.CurrentUserOnly);
                await pipe.WaitForConnectionAsync();
                using var reader = new StreamReader(pipe, Encoding.UTF8, false, 4096, true);
                using var writer = new StreamWriter(pipe, new UTF8Encoding(false), 4096, true) { AutoFlush = true };
                output = writer;
                Emit("connected", new { protocol = 1 });
                string line;
                while ((line = await reader.ReadLineAsync()) != null)
                {
                    if (line.Length > 1048576) throw new InvalidDataException("IPC request exceeds limit");
                    _ = Handle(line);
                }
            }
            catch (Exception error) { Log.Warn("cody-engine", "pipe closed: " + error.GetType().Name); }
            finally { output = null;CodyIndependentInput.End();host.DispatcherQueue.TryEnqueue(()=>host.ClickyDrive?.HandleEscape());await CodyIcueLighting.Close(); }
        }
    }

    private static async Task Handle(string line)
    {
        string id = "";
        try
        {
            using var document = JsonDocument.Parse(line);
            var request = document.RootElement.Clone();
            id = request.GetProperty("id").GetString() ?? "";
            string command = request.GetProperty("command").GetString() ?? "";
            if(command == "utility-route")
            {
                bool accepted = request.GetProperty("turn").GetString() == turn && utilityDecision?.TrySetResult(request.GetProperty("handled").GetBoolean()) == true;
                await Send(new { id, result = new { accepted } });
                return;
            }
            if (command == "icue-discover")
            {
                await Send(new { id, result = await CodyIcueLighting.Discover() });
                return;
            }
            if (command == "icue-color")
            {
                var value = request.GetProperty("color");
                byte[] color = value.ValueKind == JsonValueKind.Null ? null : value.EnumerateArray().Select(channel => channel.GetByte()).ToArray();
                if (color != null && color.Length != 3) throw new ArgumentException("An RGB color requires three channels.");
                await Send(new { id, result = await CodyIcueLighting.SetColor(color) });
                return;
            }
            if (command == "icue-close")
            {
                await CodyIcueLighting.Close();
                await Send(new { id, result = new { closed = true } });
                return;
            }
            object result = await OnUi(async () =>
            {
                var session = (CompanionSession)host.Services.Companion;
                string Text(string name, string fallback = "") => request.TryGetProperty(name, out var p) ? p.GetString() ?? fallback : fallback;
                switch (command)
                {
                    case "browser-preference-state":return await Task.Run(WindowsBrowserPreference.Current.Snapshot);
                    case "browser-preference-select":return await Task.Run(()=>WindowsBrowserPreference.Current.Select(Text("browserId")));
                    case "browser-preference-open":
                        string webUrl=Text("url");
                        if(!WindowsBrowserPreference.IsWebUrl(webUrl))throw new ArgumentException("Expected an HTTP or HTTPS link.");
                        if(!WindowsBrowserPreference.Current.TryOpenOverride(webUrl))ShellOpen.Start(webUrl);
                        return new{opened=true};
                    case "browser-setup-state":return CodyBrowserSetup.Snapshot();
                    case "browser-setup-choice":return await CodyBrowserSetup.Choose(Text("choice"),Text("targetId"),Text("browser"));
                    case "browser-setup-folder":return CodyBrowserSetup.Folder();
                    case "tasks-state":return CodyJobReports.Snapshot(host);
                    case "task-clear":return CodyJobReports.Clear(host,Text("taskId"));
                    case "tasks-clear-finished":return CodyJobReports.ClearFinished(host);
                    case "task-preview":return CodyJobReports.Preview(host,Text("taskId"));
                    case "task-open-output":return CodyJobReports.OpenOutput(host,Text("taskId"),Text("outputId"));
                    case "task-detail":return CodyJobReports.Detail(host,Text("taskId"));
                    case "task-action":return await CodyJobReports.Act(host,Text("taskId"),Text("action"),Text("text"));
                    case "deployment-state":return new{modules=System.Diagnostics.Process.GetCurrentProcess().Modules.Cast<System.Diagnostics.ProcessModule>().Where(module=>new[]{"coreclr.dll","Microsoft.UI.Xaml.dll","Microsoft.WindowsAppRuntime.dll","hostfxr.dll"}.Contains(module.ModuleName,StringComparer.OrdinalIgnoreCase)).Select(module=>new{name=module.ModuleName,path=module.FileName}).ToArray()};
                    case "deep-link":
                        string link=Text("url");if(link.Length>25000||!Uri.TryCreate(link,UriKind.Absolute,out var uri)||uri.Scheme!="heyclicky")throw new ArgumentException("Invalid sign-in link.");host.HandleForwardedArgs(new[]{link});return new{accepted=true};
                    case "input-routing-checks":return await CodyIndependentInput.CheckRouting(request.TryGetProperty("clickSearch",out var clickSearch)&&clickSearch.GetBoolean());
                    case "input-target-diagnostics":return CodyIndependentInput.Diagnose();
                    case "control-overlay-order":return CodyOverlayOrder.Register((uint)request.GetProperty("clientPid").GetInt32(),request.GetProperty("handles").EnumerateArray().Select(h=>h.GetString()).ToArray(),Text("islandHandle"));
                    case "control-overlay-order-state":return CodyOverlayOrder.Snapshot();
                    case "control-overlay-order-contender":return CodyOverlayOrder.TestContender(request.GetProperty("show").GetBoolean());
                    case "drive-state": return CodyDriveVisuals.Snapshot();
                    case "independent-input-probe":return await CodyIndependentInput.Probe(Text("handle"),request.GetProperty("x").GetDouble(),request.GetProperty("y").GetDouble(),Text("text"),Text("gesture","click"),Text("key"),request.TryGetProperty("systemInput",out var probeSystem)&&probeSystem.GetBoolean());
                    case "control-fixtures-create":return CodyControlFixtures.Create();
                    case "control-fixtures-focus":return CodyControlFixtures.Focus(Text("family"));
                    case "control-fixtures-state":return CodyControlFixtures.State();
                    case "control-fixtures-restore":return CodyControlFixtures.RestoreNative();
                    case "control-fixtures-close":CodyControlFixtures.Close();return new{closed=true};
                    case "permissions-state":return PermissionState();
                    case "plugins-list":return await CodyPlugins.List(host);
                    case "mentions-list":return await CodyMentions.List(host);
                    case "mentions-check":
                        await CodyMentions.Resolve(host,Text("capabilityId"),refresh:true);
                        return new{available=true};
                    case "agents-state":return CodyAgents.State(host);
                    case "heyclicky-usage":return await CodyAgents.Usage(host);
                    case "agents-configure":return await CodyAgents.Configure(host,request);
                    case "agents-privacy":return CodyAgents.OpenPrivacy(host,Text("capability"));
                    case "plugins-action":return await CodyPlugins.Act(host,Text("pluginId"),Text("action"),Text("accountId"));
                    case "plugins-add":return CodyPlugins.Add(host,Text("name"),Text("url"),Text("apiKey"));
                    case "model-zoom-state":return await CodyModelZoom.Snapshot();
                    case "model-drag-state":return await CodyModelDrag.Snapshot();
                    case "model-drag-test":if(!zoomFixture&&!CodyModelDrag.Active)throw new InvalidOperationException("Create the local model fixture first.");return new{accepted=CodyModelZoom.DragForTest(Text("action"),request.GetProperty("x").GetInt32(),request.GetProperty("y").GetInt32(),request.TryGetProperty("ctrl",out var ctrl)&&ctrl.ValueKind==JsonValueKind.True)};
                    case "legacy-shell-test":return host.Dock?.VerifyEngineShellHidden() ?? throw new InvalidOperationException("Task services are not ready.");
                    case "drawing-controls-state":return await CodyDrawingControls.Snapshot(host);
                    case "screenshot-context":return CodyScreenshot.Context();
                    case "drawing-export":return CodyDrawingExports.Stage(host, Text("token"));
                    case "drawing-controls-test-drop":
                        if(!zoomFixture)throw new InvalidOperationException("Create the local drawing fixture first.");
                        return await CodyDrawingControls.CardDropForTest(host,request.TryGetProperty("dx",out var dropX)?dropX.GetDouble():0,request.TryGetProperty("dy",out var dropY)?dropY.GetDouble():0);
                    case "drawing-controls-test-continuation":
                        if(!zoomFixture)throw new InvalidOperationException("Create the local drawing fixture first.");
                        var rememberContinuationProbe=CodyDrawingFollow.RememberCapture();
                        var continuationProbeFrame=(await host.Real.Capture.CaptureAllAsync()).First();
                        rememberContinuationProbe?.Invoke(continuationProbeFrame,continuationProbeFrame.Jpeg);
                        return new{allowed=CodyDrawingControls.CanContinue(host.Real.Canvas,continuationProbeFrame)};
                    case "drawing-controls-test-close":if(!zoomFixture)throw new InvalidOperationException("Create the local model fixture first.");CodyDrawingControls.CloseForTest(host);return new{closed=true};
                    case "drawing-controls-test-screen-change":if(!zoomFixture)throw new InvalidOperationException("Create the local drawing fixture first.");var changeReason=Text("reason");if(changeReason is not ("click" or "app switch" or "space change" or "scroll"))throw new InvalidOperationException("Unsupported test reason.");CodyDrawingControls.ScreenChangeForTest(host,changeReason);return new{changed=true};
                    case "drawing-controls-test-press":
                        if(!zoomFixture)throw new InvalidOperationException("Create the local drawing fixture first.");
                        CodyDrawingControls.PressForTest(host,new PointD(request.GetProperty("x").GetInt32(),request.GetProperty("y").GetInt32()));
                        return new{accepted=true};
                    case "drawing-controls-test-finish":if(!zoomFixture)throw new InvalidOperationException("Create the local drawing fixture first.");host.Real.Canvas.Finish();host.Real.Canvas.IsStreamingNarration=false;return new{finished=true};
                    case "drawing-controls-test-highlight":
                        if(host.Real.Canvas.IsShowingDrawing&&!zoomFixture)throw new InvalidOperationException("Keep the existing drawing; this check requires an empty canvas.");
                        if(request.TryGetProperty("window",out var fixtureWindow)&&
                            CodyDrawingOwner.Capture()?.WindowHandle.ToString()!=fixtureWindow.GetString())
                            throw new InvalidOperationException("The drawing fixture lost the target window before capture.");
                        if(request.TryGetProperty("windowTitlePrefix",out var fixtureTitle)&&
                            CodyDrawingOwner.Capture()?.WindowTitle.StartsWith(fixtureTitle.GetString(),StringComparison.Ordinal)!=true)
                            throw new InvalidOperationException("The drawing fixture lost the target window before capture.");
                        double Fraction(JsonElement mark,string name)
                        {
                            double value=mark.GetProperty(name).GetDouble();
                            return value>=0&&value<=1?value:throw new ArgumentOutOfRangeException(name);
                        }
                        var rememberHighlight=CodyDrawingFollow.RememberCapture();
                        var highlightFrame=(await host.Real.Capture.CaptureAllAsync()).First();
                        rememberHighlight?.Invoke(highlightFrame,highlightFrame.Jpeg);
                        string Ring(JsonElement mark)=>FormattableString.Invariant($"ring({Fraction(mark,"x")*highlightFrame.PixelWidth},{Fraction(mark,"y")*highlightFrame.PixelHeight},{Fraction(mark,"width")*highlightFrame.PixelWidth},{Fraction(mark,"height")*highlightFrame.PixelHeight});");
                        string highlightProgram=request.TryGetProperty("marks",out var testMarks)
                            ? string.Join("\n",testMarks.EnumerateArray().Take(8).Select(Ring)) : Ring(request);
                        host.Real.Canvas.BeginProgram(highlightFrame,host.Services.Settings.CursorColorHex);
                        var highlightFeed=host.Real.Canvas.Feed(highlightProgram,true);
                        for(int line=0;line<Math.Max(1,highlightFeed.Lines.Count);line++)host.Real.Canvas.ReleaseLine(line);
                        host.Real.Canvas.Finish();
                        zoomFixture=true;
                        return new{created=true};
                    case "drawing-controls-test-card":
                    case "drawing-controls-test-empty":
                        if(host.Real.Canvas.IsShowingDrawing&&!zoomFixture)throw new InvalidOperationException("Keep the existing drawing; this check requires an empty canvas.");
                        var rememberTestDrawing=CodyDrawingFollow.RememberCapture();
                        var emptyCaptures=await host.Real.Capture.CaptureAllAsync();
                        int testDisplay=request.TryGetProperty("displayIndex",out var selectedDisplay)?selectedDisplay.GetInt32():0;
                        if(testDisplay<0||testDisplay>=emptyCaptures.Count)throw new ArgumentOutOfRangeException("displayIndex");
                        var testFrame=emptyCaptures[testDisplay];
                        rememberTestDrawing(testFrame,testFrame.Jpeg);
                        if(zoomFixture&&request.TryGetProperty("alternateLayout",out var alternate)&&alternate.ValueKind==JsonValueKind.True)
                        {
                            var bounds=testFrame.Display.BoundsPx;
                            var viewport=new RectD(bounds.X+bounds.Width/2,bounds.Y,bounds.Width/2,bounds.Height);
                            testFrame=testFrame with {Display=testFrame.Display with{Index=-1,BoundsPx=viewport,WorkAreaPx=viewport,Scale=1.5,IsPrimary=false}};
                        }
                        if(request.TryGetProperty("append",out var appendProgram)&&appendProgram.ValueKind==JsonValueKind.True)
                            session.BeginDrawingProgram(testFrame,host.Services.Settings.CursorColorHex);
                        else host.Real.Canvas.BeginProgram(testFrame,host.Services.Settings.CursorColorHex);
                        host.Real.Canvas.IsStreamingNarration=true;
                        bool testCard=command=="drawing-controls-test-card";
                        var secondCard=request.TryGetProperty("overlap",out var overlap)&&overlap.ValueKind==JsonValueKind.True
                            ?"paper(490,150,310,250,{title:'Second canvas',board:'plain'});":"";
                        var testDrawingFeed=host.Real.Canvas.Feed(testCard?"say('A test drawing.');paper(160,120,460,380,{title:'Drawing control test',board:'plain'});ring(220,220,100,100);"+secondCard+"say('Done.');":"say('No drawing in this response.');",false);
                        for(int testLine=0;testLine<Math.Max(1,testDrawingFeed.Lines.Count);testLine++)host.Real.Canvas.ReleaseLine(testLine);
                        zoomFixture=true;return new{created=true,empty=!testCard,displayCount=emptyCaptures.Count};
                    case "model-zoom-test":return new{accepted=CodyModelZoom.WheelForTest(Text("handle"),request.GetProperty("delta").GetInt32())};
                    case "model-zoom-point-test":return new{accepted=CodyModelZoom.WheelAtPointForTest(request.GetProperty("x").GetInt32(),request.GetProperty("y").GetInt32(),request.GetProperty("delta").GetInt32())};
                    case "model-zoom-image":return new{png=Convert.ToBase64String(host.Real.Canvas.RenderDrawingPng(overScreenshot:false)??Array.Empty<byte>())};
                    case "model-zoom-demo":
                        bool appendModel=request.TryGetProperty("append",out var appendModelValue)&&appendModelValue.ValueKind==JsonValueKind.True;
                        if(host.Real.Canvas.IsShowing&&host.Real.Canvas.InkedMarkCount>0&&!(zoomFixture&&appendModel))throw new InvalidOperationException("Keep the existing drawing; zoom verification requires an empty canvas.");
                        var rememberModelDrawing=CodyDrawingFollow.RememberCapture();
                        var captures=await host.Real.Capture.CaptureAllAsync();var capture=captures.First();
                        rememberModelDrawing(capture,capture.Jpeg);
                        if(appendModel)session.BeginDrawingProgram(capture,host.Services.Settings.CursorColorHex);
                        else host.Real.Canvas.BeginProgram(capture,host.Services.Settings.CursorColorHex);
                        bool streaming=request.TryGetProperty("streaming",out var streamingValue)&&streamingValue.ValueKind==JsonValueKind.True;host.Real.Canvas.IsStreamingNarration=streaming;
                        string extraHighlight=request.TryGetProperty("highlight",out var showHighlight)&&showHighlight.ValueKind==JsonValueKind.True?"ring(800,200,120,80);":"";
                        var feed=host.Real.Canvas.Feed((streaming?"say('Generating the model.');paper(160,120,460,380,{title:'3D generation',board:'plain'});":"")+"scene3d(180,140,420,340,s=>{s.box({w:1.7,h:1.2,d:1.1});s.camera({spin:0});});"+extraHighlight+(streaming?"say('Adding more detail.');":""),!streaming);
                        for(int i=0;i<Math.Max(1,feed.Lines.Count);i++)host.Real.Canvas.ReleaseLine(i);if(!streaming)host.Real.Canvas.Finish();zoomFixture=true;return new{created=true,lines=feed.Lines.Count};
                    case "model-zoom-demo-clear":if(zoomFixture){host.Real.Canvas.Clear(false);host.Real.Canvas.IsStreamingNarration=false;zoomFixture=false;}return new{cleared=true};
                    case "monitor-access-state": return CodyMonitorAccess.Snapshot();
                    case "monitor-access-configure":
                        if (session.State != VoiceState.Idle || host.ClickyDrive?.IsDriving == true)
                            throw new InvalidOperationException("Finish or stop the current request before changing monitor access.");
                        CodyMonitorAccess.Configure(request);
                        session.Cancel();
                        host.Real.ClearDrawings();
                        return CodyMonitorAccess.Snapshot();
                    case "permissions-configure":
                        bool? readAppsValue=request.TryGetProperty("readApps",out var readApps)?readApps.GetBoolean():null,extraUsageValue=request.TryGetProperty("extraUsage",out var extraUsage)?extraUsage.GetBoolean():null;
                        string folderValue=null;if(request.TryGetProperty("workingFolder",out var folder)){folderValue=folder.GetString();if(string.IsNullOrWhiteSpace(folderValue)||!Path.IsPathFullyQualified(folderValue)||!Directory.Exists(folderValue))throw new ArgumentException("Choose an existing working folder.");folderValue=Path.GetFullPath(folderValue);}
                        CodyPermissions.Configure(request.TryGetProperty("enabled",out var enabled)?enabled.GetBoolean():null,request.TryGetProperty("level",out var level)?level.GetString():null,request.TryGetProperty("computerUse",out var computerUse)?computerUse.GetBoolean():null,request.TryGetProperty("backgroundTasks",out var backgroundTasks)?backgroundTasks.GetBoolean():null);
                        host.Real.Core.Settings.Update(s=>{
                            if(readAppsValue.HasValue)s.OneBrainReadsApps=readAppsValue.Value;
                            if(extraUsageValue.HasValue)s.AgentAutoApproveExtraUsage=extraUsageValue.Value;
                            if(folderValue!=null)s.AgentFolderPath=folderValue;
                        });
                        if(!CodyPermissions.CanUseComputer)host.ClickyDrive?.HandleEscape();Consent.ApplyPolicy();Emit("permissions-changed",PermissionState());return PermissionState();
                    case "permissions-probe":
                        var probe=new CodyConsent{Policy=CodyPermissions.Decision};bool? approved=null;string key=Text("kind")=="agent"?"job:permission-probe":"takeover-card";
                        probe.Request(key,"Permission routing check","No computer action is performed",answer=>approved=answer);
                        return new{decided=approved.HasValue,allowed=approved,pending=probe.Snapshot().Length,context=CodyPermissions.Context};
                    case "cursor-style-status":return new{presentation="cody",originalOverlayCreated=host.Real.Cursor.Inner!=null};
                    case "quiet-control-state":return new{instructions=CodyCommunication.Instructions,driveFact=CodyCommunication.DriveFact("Complete the quiz quickly.",null),waitsForNarration=CodyCommunication.WaitForActionNarration(EngineMode)};
                    case "identity-state":return new{displayName="C.O.D.Y.",spokenName="Cody",promptPath=CodyIdentity.PromptPath,instructions=CodyIdentity.Prompt,routingInstructions=CodyActionRouting.Instructions,communicationInstructions=CodyCommunication.Instructions,speechExample=CodyIdentity.ForSpeech("C.O.D.Y. is ready."),backgroundInstructions=File.ReadAllText(Path.Combine(AppContext.BaseDirectory,"BundledResources","clicky-model-instructions.md"))};
                    case "text-client":
                        int clientPid = request.GetProperty("clientPid").GetInt32();
                        nint.TryParse(Text("islandWindow"), out var islandWindow);
                        CodyProofread.Client(clientPid);
                        CodyDrawingOwner.Client(clientPid, islandWindow);
                        return new{registered=true};
                    case "drawing-neutral-window":
                        if (!nint.TryParse(Text("window"), out var neutralWindow) ||
                            !CodyDrawingOwner.NeutralWindow(neutralWindow, request.GetProperty("enabled").GetBoolean()))
                            throw new InvalidOperationException("Expected a Cody note window.");
                        return new { registered = true };
                    case "drawing-scope":
                        return await CodyDrawingControls.SetScope(host, request.GetProperty("global").GetBoolean());
                    case "drawing-scope-test-request":
                        CodyDrawingScope.ForRequest(Text("text"));return new { global = CodyDrawingScope.GlobalRequest };
                    case "text-capture":return new{target=await CodyProofread.Capture(request.GetProperty("clientPid").GetInt32())};
                    case "proofread":return await CodyProofread.Run(host,Text("target"));
                    case "word-plan":
                        if(session.State!=VoiceState.Idle)throw new InvalidOperationException("Finish the current voice session before drafting a Word document.");
                        return await CodyWordPlan.Generate(host,Text("text"),Text("context"),Text("assets"),
                            request.TryGetProperty("insertOnly",out var insertOnly)&&insertOnly.ValueKind==JsonValueKind.True);
                    case "drive-stop": CancelCurrent();return new {stopped=true};
                    case "approval-state":
                        host.ClickyDriveConsent?.SyncCodyApprovals();Consent.Sweep();return Consent.Snapshot();
                    case "approval-decision":
                        Consent.Decide(Text("approvalId"),Text("decision"));return new { answered=true };
                    case "status":
                        return new { engineDirectory=AppContext.BaseDirectory,processId=Environment.ProcessId,appUserModelId=CodyProcessIdentity.Current(),dataDirectory=AppPaths.Root,stateDirectory=CodyPaths.StateRoot,recognitionLanguage = RecognitionLanguage, automaticUpdatesEnabled = AutomaticUpdatesEnabled, signedIn = host.Services.Auth.IsSignedIn, state = cachedSpeaking ? "Responding" : session.State.ToString(), cachedPlaybacks, customSpeech, voice = host.Real.Core.Settings.Read(s => s.VoiceIdentifier), speed = host.Real.Core.Settings.Read(s => s.SpeechSpeed), voiceReplies = host.Services.Settings.LibraryModeEnabled, audioPlaybackStarts = session.AudioPlaybackBeganCount };
                    case "speech-subtitles-configure":
                        bool enableSubtitles = request.GetProperty("enabled").GetBoolean();
                        if (enableSubtitles != speechSubtitlesEnabled)
                        {
                            speechSubtitlesEnabled = enableSubtitles;
                            if (enableSubtitles) session.Mouth.PlaybackLineQueued += subtitlePlayback.Enqueue;
                            else
                            {
                                session.Mouth.PlaybackLineQueued -= subtitlePlayback.Enqueue;
                                subtitlePlayback.Clear();
                            }
                        }
                        return new { enabled = speechSubtitlesEnabled };
                    case "attachments-text":
                        bool previewAttachment = request.TryGetProperty("preview", out var previewValue) && previewValue.ValueKind == JsonValueKind.True;
                        var content = await Attachments.ReadForChatAsync(CodyAttachments.Paths(request), includeImages: false,
                            maximumCharacters: previewAttachment ? 1600 : HeyClicky.Core.Documents.DocumentText.MaximumCharacters);
                        return new { context = content.Context };
                    case "submit":
                        StopSpeech();
                        if (!host.Services.Auth.IsSignedIn) throw new InvalidOperationException("Sign in to HeyClicky first.");
                        if (session.State != VoiceState.Idle) throw new InvalidOperationException("A native turn is already active.");
                        string text = Text("text").Trim();
                        if (text.Length == 0 || text.Length > 25000) throw new ArgumentException("Enter a message under 25,000 characters.");
                        string capabilityId = Text("capabilityId");
                        int textStart = textStartGeneration;
                        var capability = capabilityId.Length == 0 ? null : await CodyMentions.Resolve(host, capabilityId);
                        if (textStart != textStartGeneration) return new { cancelled = true };
                        if (session.State != VoiceState.Idle) throw new InvalidOperationException("A native turn is already active.");
                        turn = Text("turn", id);
                        bool speak = request.TryGetProperty("speak", out var speakValue) ? speakValue.GetBoolean() : host.Services.Settings.LibraryModeEnabled;
                        CodyDrawingScope.ForRequest(text);
                        var drawingBaseline = CodyAnswerVisuals.Before(host);
                        await WithCompanionTurn(turn, () => capability == null
                            ? session.SubmitTextAsync(text,speak,CodyAttachments.Paths(request))
                            : session.SubmitTextWithCapabilityAsync(text,speak,CodyAttachments.Paths(request),capability));
                        if (textStart != textStartGeneration) return new { cancelled = true };
                        return new { text = session.ResponseText, audioPlaybackStarts = session.AudioPlaybackBeganCount,
                            wordImages = CodyAnswerVisuals.Save(host, drawingBaseline) };
                    case "speak":
                        turn = Text("turn", id);
                        return await SpeakFast(Text("text"));
                    case "keyboard-entry":
                        var entryResult=await HeyClicky.App.Wiring.PlatformDesktopActions.EnterTextAsync(
                            Text("text"),Text("words"),CancellationToken.None);
                        return new{status=entryResult.Status,reason=entryResult.Reason};
                    case "plezy-play":
                        return await CodyPlezy.Play(Text("title"));
                    case "game-prepare":
                        StopSpeech();
                        return await CodyGameAudio.Prepare(host,Text("move"));
                    case "game-play":
                        string cueText=Text("text");
                        return await CodyGameAudio.Play(host,cueText,()=>Emit("game-cue",new {text=cueText,turn}));
                    case "microphone-mute":
                        bool microphoneMuted=request.GetProperty("muted").GetBoolean();
                        string muteFile=Path.Combine(CodyPaths.StateRoot,"microphone-muted");
                        if(microphoneMuted)File.WriteAllText(muteFile,"muted");else if(File.Exists(muteFile))File.Delete(muteFile);
                        MicrophoneMuted=microphoneMuted;
                        if(microphoneMuted){
                            if(!voiceEnding||session.State==VoiceState.Listening){voiceStartGeneration++;voiceEnding=false;}
                            host.Real.Dictation.CancelActiveSession();
                            if(session.State==VoiceState.Listening)session.Cancel();
                            CodyVoiceActivity.End();
                        }
                        return new { muted=MicrophoneMuted };
                    case "begin":
                        if(CodyIndependentInput.Active)throw new InvalidOperationException("Press Esc to stop computer use first.");
                        if(MicrophoneMuted)throw new InvalidOperationException("C.O.D.Y. microphone is muted. Press Ctrl + Alt + M to unmute.");
                        StopSpeech(request.TryGetProperty("gameDuplex", out var duplex) && duplex.GetBoolean());
                        int voiceStart=++voiceStartGeneration;
                        voiceEnding=false;
                        string textTarget=request.TryGetProperty("captureText",out var captureText)&&captureText.GetBoolean()?await CodyProofread.Capture(request.GetProperty("clientPid").GetInt32()):null;
                        if(voiceStart!=voiceStartGeneration)return new { listening=false };
                        turn = Text("turn", id);
                        wakeAudioTurn=null;
                        utilityOnly = request.TryGetProperty("utilityOnly", out var onlyUtility) && onlyUtility.GetBoolean();
                        lastTranscript = routedUtility = null;
                        byte[] audioPrefix=Array.Empty<byte>();
                        if(request.TryGetProperty("audioPrefix",out var prefixAudio)){
                            string encoded=prefixAudio.GetString();
                            int maxEncodedLength=(CodyKeywordListener.MaxPrefixBytes+2)/3*4;
                            if(encoded==null||encoded.Length>maxEncodedLength)throw new ArgumentException("Invalid wake audio prefix.");
                            audioPrefix=Convert.FromBase64String(encoded);if(audioPrefix.Length%2!=0)throw new ArgumentException("Invalid wake audio samples.");
                        }
                        if(MicrophoneMuted)throw new InvalidOperationException("C.O.D.Y. microphone is muted. Press Ctrl + Alt + M to unmute.");
                        bool wake=request.TryGetProperty("wake",out var wakeCapture)&&wakeCapture.GetBoolean();
                        bool streamed=wake&&request.TryGetProperty("streamedAudio",out var streamAudio)&&streamAudio.GetBoolean();
                        CodyVoiceActivity.Begin(host.Services.Microphone,wake&&!streamed);
                        voiceDrawingBaseline = CodyAnswerVisuals.Before(host);
                        await session.BeginPushToTalkWithPrefixAsync(audioPrefix,streamed);
                        if(voiceStart!=voiceStartGeneration)return new { listening=false };
                        if(MicrophoneMuted){session.Cancel();CodyVoiceActivity.End();return new { listening=false,textTarget };}
                        if(streamed&&session.State==VoiceState.Listening){
                            wakeAudioTurn=turn;
                            CodyVoiceActivity.Begin(host.Services.Microphone,true,streamed:true);
                        }
                        return new { listening = session.State == VoiceState.Listening, textTarget };
                    case "wake-audio":
                        if(MicrophoneMuted||host.Real.Dictation.IsSessionActive||wakeAudioTurn!=turn||Text("turn")!=turn||session.State!=VoiceState.Listening)return new{accepted=false};
                        string pcm=Text("pcm");
                        int maxFrame=WasapiMicrophoneCapture.BytesPerFrame;
                        if(pcm.Length==0||pcm.Length>(maxFrame+2)/3*4)throw new ArgumentException("Invalid wake audio frame.");
                        byte[] frame=Convert.FromBase64String(pcm);
                        if(frame.Length==0||frame.Length>maxFrame||frame.Length%2!=0)throw new ArgumentException("Invalid wake audio samples.");
                        bool accepted=session.PushExternalVoiceFrame(frame);
                        if(accepted)CodyVoiceActivity.StreamFrame(frame,WasapiMicrophoneCapture.CaptureSampleRate);
                        return new{accepted};
                    case "end":
                        if(Text("turn",turn)!=turn||voiceEnding)return new { cancelled = true };
                        int voiceEnd=voiceStartGeneration;
                        voiceEnding = true; routedUtility = null;voiceControlStopped=false;
                        try { await WithCompanionTurn(turn, session.EndPushToTalkAsync); }
                        catch(OperationCanceledException) when(routedUtility != null||voiceControlStopped) { }
                        finally { if(voiceEnd==voiceStartGeneration)voiceEnding = false; }
                        if(voiceEnd!=voiceStartGeneration)return new { cancelled = true };
                        return new { text = session.ResponseText, utilityText = routedUtility, transcript = lastTranscript,controlStopped=voiceControlStopped,
                            wordImages = routedUtility == null && !voiceControlStopped && voiceDrawingBaseline != null
                                ? CodyAnswerVisuals.Save(host, voiceDrawingBaseline) : Array.Empty<string>() };
                    case "cancel": voiceStartGeneration++;voiceEnding=false;textStartGeneration++;CodyIndependentInput.End();host.ClickyDrive?.HandleEscape();CodyProofread.Cancel();CodyWordPlan.Cancel();StopSpeech(); session.Cancel(); return new { cancelled = true };
                    case "fresh": voiceStartGeneration++;voiceEnding=false;textStartGeneration++;session.StartFreshSession(); return new { fresh = true };
                    case "clear": host.Real.ClearDrawings(); return new { cleared = true };
                    case "clear-2d-drawings": await host.Real.ClearTwoDimensionalDrawings(); return new { cleared = true };
                    case "audio-state": return JsonSerializer.Deserialize<JsonElement>(NativeAudioControl.State());
                    case "desktop-frames": return CodyDesktopFrames.Snapshot();
                    case "foreground-frame-target": return CodyForegroundFrames.Target();
                    case "audio-set":
                        NativeAudioControl.SetVolume(Math.Clamp(request.GetProperty("level").GetInt32(), 0, 100));
                        return JsonSerializer.Deserialize<JsonElement>(NativeAudioControl.State());
                    case "audio-mute":
                        NativeAudioControl.SetMute(request.GetProperty("muted").GetBoolean());
                        return JsonSerializer.Deserialize<JsonElement>(NativeAudioControl.State());
                    case "voice-volume":
                        CodyCachedAudio.Current.Volume = request.GetProperty("volume").GetSingle();
                        return new { volume = CodyCachedAudio.Current.Volume };
                    case "audio-output-devices":
                    case "audio-output-select":
                    {
                        var devices = await Task.Run(() => AudioDevices.List(capture: false));
                        var settings = host.Real.Core.Settings;
                        if (command == "audio-output-select")
                        {
                            string deviceId = request.GetProperty("deviceId").GetString() ?? throw new ArgumentException("Invalid output device.");
                            var device = devices.FirstOrDefault(item => string.Equals(item.Id, deviceId, StringComparison.OrdinalIgnoreCase));
                            if (deviceId.Length > 0 && device == null)
                                throw new InvalidOperationException("That output device is no longer available. Refresh devices and try again.");
                            settings.Update(s => s.OutputDeviceId = device?.Id);
                        }
                        return new
                        {
                            selectedId = settings.Read(s => s.OutputDeviceId),
                            devices = devices.Select(device => new { id = device.Id, name = device.Name }).ToArray()
                        };
                    }
                    case "configure":
                        if(request.TryGetProperty("screenHighlight",out var highlightSetting))host.Services.Settings.ScreenHighlightEnabled=highlightSetting.GetBoolean();
                        string? cursorColor=request.TryGetProperty("cursorColor",out var cursorColorSetting)?cursorColorSetting.GetString():null;
                        if(cursorColor!=null&&!System.Text.RegularExpressions.Regex.IsMatch(cursorColor,"^#[0-9a-fA-F]{6}$"))cursorColor=null;
                        int? cursorSize=request.TryGetProperty("cursorSize",out var cursorSizeSetting)&&cursorSizeSetting.ValueKind==JsonValueKind.Number&&cursorSizeSetting.TryGetInt32(out int size)?size:null;
                        CodySystemCursor.Configure(cursorColor,cursorSize);
                        if(cursorColor!=null)host.Real.Core.Settings.Update(s=>s.CursorColorHex=cursorColor);
                        if(request.TryGetProperty("recognitionLanguage",out var recognition))ConfigureRecognition(recognition.GetString(),true);
                        host.Real.Core.Settings.Update(s =>
                        {
                            if (request.TryGetProperty("speak", out var speakSetting)) s.TypedTurnsRespondWithVoice = speakSetting.GetBoolean();
                            if (request.TryGetProperty("speed", out var speed)) s.SpeechSpeed = Math.Clamp(speed.GetDouble(), .7, 1.4);
                            if (request.TryGetProperty("voice", out var voice))
                            {
                                string value = voice.GetString();
                                if (new[] { "cedar", "marin", "alloy", "ash", "ballad", "coral", "echo", "sage", "shimmer", "verse" }.Contains(value)) s.VoiceIdentifier = value;
                            }
                        });
                        return new { configured = true };
                    case "wake-cue":host.Services.Audio.PlayEarcon("textOpen");return new{played=true};
                    case "dictation-shortcuts":return new{installed=dictationShortcuts?.Installed==true,hold="Ctrl + Win",handsFree="Ctrl + Win, pressed twice",cancel="Esc",recording=host.Real.Dictation.IsCapturingAudio};
                    case "cursor-preferences":return new{controlInputMode="system",screenHighlight=host.Services.Settings.ScreenHighlightEnabled,cursorColor=host.Real.Core.Settings.Read(s=>s.CursorColorHex),cursorSize=CodySystemCursor.SizePercent,highlightActive=host.Real.Highlight.IsEnabled};
                    case "signOut": await host.Real.Agents.SignOutAsync(); await host.Services.Auth.SignOutAsync(); return new { signedIn = false };
                    case "signIn": host.SignIn(); return new { started = true };
                    case "quit": CodyOverlayOrder.Stop();CodyIndependentInput.End();CodyTaskLibrary.Flush();host.Quit(); return new { stopping = true };
                    default: throw new ArgumentException("Unknown engine command.");
                }
            });
            await Send(new { id, result });
        }
        catch (Exception error) { await Send(new { id, error = error.Message }); }
    }

    private static object PermissionState()=>host.Real.Core.Settings.Read(s=>new{enabled=CodyPermissions.Enabled,level=CodyPermissions.Current.level,computerUse=CodyPermissions.Current.computerUse,backgroundTasks=CodyPermissions.Current.backgroundTasks,readApps=s.OneBrainReadsApps,extraUsage=s.AgentAutoApproveExtraUsage,workingFolder=s.AgentFolderPath});
    public static async Task<bool> RouteVoiceUtilityAsync(string text)
    {
        if(!IsRunning || !voiceEnding) return false;
        if(!CodyIndependentInput.Active&&CodyControlCommands.IsStop(text)){
            voiceControlStopped=true;CodyIndependentInput.End();host.DispatcherQueue.TryEnqueue(()=>host.ClickyDrive?.HandleEscape());
            return true;
        }
        var decision = utilityDecision = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        Emit("classify-utility", new { text, turn });
        try
        {
            if(!utilityOnly && !IsPrivateWhatsAppDraft(text) && !await decision.Task.WaitAsync(TimeSpan.FromMilliseconds(500)).ConfigureAwait(false))
                return false;
            routedUtility = text;
            Log.Info("cody-speed", "voice utility routed locally before capturing screen context");
            return true;
        }
        catch(TimeoutException) { throw new TimeoutException("C.O.D.Y. couldn’t route that voice request in time. Try again."); }
        finally { utilityDecision = null; }
    }

    private static bool IsPrivateWhatsAppDraft(string input)
    {
        // Keep the local draft private even if Electron misses the classification deadline.
        string text = Regex.Replace(input.Trim(), @"^(?:(?:hey\s+)?c[.\s]*o[.\s]*d[.\s]*y[,.!:]?\s+)?(?:(?:can|could|would|will) you\s+)?(?:please\s+)?", "", RegexOptions.IgnoreCase);
        if (Regex.IsMatch(text, @"^tell me\b", RegexOptions.IgnoreCase)) return false;
        return Regex.IsMatch(text, @"^(?:message|text|tell|(?:send|draft) (?:a )?message to)\s+[^\n]{1,90}?\s+(?:on|using|via)\s+whats\s?app(?:\s|[:;,]|$)|^(?:send|draft) (?:a )?whats\s?app message to\s+[^\n]{1,90}?(?:\s+saying\b|\s*[:;,]|$)", RegexOptions.IgnoreCase);
    }

    private static void StopSpeech(bool keepGame = false)
    {
        if(!keepGame)CodyGameAudio.Cancel(host);
        speechCancellation?.Cancel();
        if(customSpeech)
        {
            ClearSpeechSubtitles();
            ((CompanionSession)host.Services.Companion).InterruptForDrive();
            host.Services.Audio.Flush();
            customSpeech = cachedSpeaking = false;
            Emit("phase", new { state = "Idle", turn });
        }
    }

    private static async Task WithCompanionTurn(string owner, Func<Task> action)
    {
        string previous = companionTurn.Value;
        companionTurn.Value = owner;
        try { await action(); }
        finally { companionTurn.Value = previous; }
    }

    private static async Task<object> SpeakFast(string text)
    {
        string owner = turn;
        text=CodyIdentity.ForSpeech(CodyCommunication.ChatReplyForSpeech(text));
        StopSpeech();
        if(!host.Services.Auth.IsSignedIn) return new { spoken = false, cached = false };
        var cancellation = speechCancellation = new CancellationTokenSource();
        var token = cancellation.Token;
        customSpeech = true;
        var clock = System.Diagnostics.Stopwatch.StartNew();
        var session = (CompanionSession)host.Services.Companion;
        string voice = host.Real.Core.Settings.Read(s => s.VoiceIdentifier);
        double speed = host.Real.Core.Settings.Read(s => s.SpeechSpeed);
        string path = CodyCachedAudio.CachePath(text, voice, speed, host.Services.Audio.SampleRate);
        bool hit = path != null && File.Exists(path) && new FileInfo(path).Length > host.Services.Audio.SampleRate / 2 && new FileInfo(path).Length <= host.Services.Audio.SampleRate * 2 * 15;
        bool playCached = hit && !UseSubtitlesWithoutAudio();
        int recording = 0;
        bool spoken = false;
        try
        {
            if(playCached)
            {
                byte[] pcm = await File.ReadAllBytesAsync(path, token);
                token.ThrowIfCancellationRequested();
                host.Services.Audio.PrepareForUpcomingAudio();
                var audio = host.Services.Audio;
                var subtitle = speechSubtitlesEnabled ? new SpeechPlaybackLine(text,
                    audio.Buffered.TotalSeconds + audio.PlayedSeconds, pcm.Length / (2.0 * audio.SampleRate)) : null;
                host.Services.Audio.Enqueue(pcm);
                if (subtitle != null) subtitlePlayback.Enqueue(subtitle);
                cachedSpeaking = true; cachedPlaybacks++;
                Emit("phase", new { state = "Responding", turn = owner });
                Log.Info("cody-speed", $"cached confirmation queued in {clock.ElapsedMilliseconds} ms ({pcm.Length} bytes)");
                while(host.Services.Audio.Buffered > TimeSpan.Zero) await Task.Delay(15, token);
                spoken = true;
            }
            else
            {
                if(path != null && !hit) recording = CodyCachedAudio.Current.BeginRecording();
                await WithCompanionTurn(owner, async () => { spoken = await session.AnnounceAsync(text, showAtCursor: false, ct: token); });
            }
            return new { spoken, cached = playCached, elapsedMs = clock.ElapsedMilliseconds };
        }
        finally
        {
            if(recording != 0) CodyCachedAudio.Current.EndRecording(path, spoken && !token.IsCancellationRequested, recording);
            if(ReferenceEquals(speechCancellation,cancellation))
            {
                customSpeech = cachedSpeaking = false;
                speechCancellation = null;
                if(owner == turn)Emit("phase", new { state = "Idle", turn = owner });
            }
        }
    }

    private static bool UseSubtitlesWithoutAudio() => speechSubtitlesEnabled && !NativeAudioControl.HasDefaultOutput();
    private static void PublishPlaybackSubtitle(string text)
    {
        if (!speechSubtitlesEnabled) return;
        if (text == null) Emit("speech-subtitle-end", new { });
        else Emit("speech-subtitle", new { text, playing = true });
    }
    private static void PublishSpeechSubtitle(string text, double seconds)
    {
        if(speechSubtitlesEnabled && !string.IsNullOrWhiteSpace(text)) Emit("speech-subtitle", new { text, seconds });
    }
    private static void ClearSpeechSubtitles()
    {
        subtitlePlayback?.Clear();
        if(speechSubtitlesEnabled) Emit("speech-subtitle-clear", new { });
    }

    private static Task<object> OnUi(Func<Task<object>> action)
    {
        var completion = new TaskCompletionSource<object>(TaskCreationOptions.RunContinuationsAsynchronously);
        if (!host.DispatcherQueue.TryEnqueue(async () =>
        {
            try { completion.TrySetResult(await action()); }
            catch (Exception error) { completion.TrySetException(error); }
        })) completion.TrySetException(new InvalidOperationException("Engine UI dispatcher is stopping."));
        return completion.Task;
    }

    internal static void PublishDrive(object data)=>Emit("computer-control",data);
    internal static void PublishJobReport(object data)=>Emit("job-report",data);
    internal static void PublishTasks(object data)=>Emit("background-tasks",data);
    internal static void PublishBrowserSetup(object data)=>Emit("browser-setup",data);
    internal static void PublishCursor(object data)=>Emit("cursor-state",data);
    internal static void PublishAgentLaunch(object data)=>Emit("agent-launch",data);
    internal static void PublishIcueDisconnected()=>Emit("icue-disconnected",new {});
    private static void Emit(string name, object data) => _ = Send(new { @event = name, data });
    private static async Task Send(object value)
    {
        string json = JsonSerializer.Serialize(value);
        await writes.WaitAsync();
        try { if (output != null) await output.WriteLineAsync(json); }
        catch (IOException) { }
        catch (ObjectDisposedException) { }
        finally { writes.Release(); }
    }
}
