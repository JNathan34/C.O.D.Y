using System;
using System.Collections;
using System.Collections.Generic;
using System.Linq;
using System.Numerics;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using HeyClicky.Drawing;
using HeyClicky.Platform.Capture;
using HeyClicky.Platform.Input;
using HeyClicky.Platform.Win32;
using Windows.Graphics;
using Windows.UI.Composition;

namespace HeyClicky.App.Cody;

// The bundled drawing canvas hides its card handles until narration ends.
// Refresh those same controls on its drawing thread while a program is streaming.
internal static class CodyDrawingControls
{
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(nint window);
    [DllImport("user32.dll")] private static extern bool ShowWindow(nint window,int command);
    private const BindingFlags Members=BindingFlags.Instance|BindingFlags.Public|BindingFlags.NonPublic;
    private sealed class RefreshState { internal int Queued; }
    private static readonly ConditionalWeakTable<ScreenDrawingCanvas,RefreshState> refreshStates=new();
    private static int offeredGeneration=-1;
    private static ScreenDrawingCanvas offeredCanvas;
    private static string error;
    private static object Field(object value,string name)=>value?.GetType().GetField(name,Members)?.GetValue(value);
    private static object Property(object value,string name)=>value?.GetType().GetProperty(name,Members)?.GetValue(value);
    private static void Invoke(object value,string name,params object[] args)=>value?.GetType().GetMethod(name,Members)?.Invoke(value,args);
    private static int ModelCount(ScreenDrawingCanvas canvas)
    {
        return ReadOnDrawingThread(canvas,()=>{
            object painter=Field(canvas,"painter"),figures=Property(painter,"Figures")??Field(painter,"Figures");
            if(Field(figures,"stages") is not IDictionary stages)return 0;
            int count=0;
            foreach(DictionaryEntry entry in stages){
                object figure=entry.Value,handle=Field(figure,"Handle");
                if(handle!=null?Property(handle,"IsShown") is true&&Property(handle,"Handle") is nint hwnd&&IsWindowVisible(hwnd):Field(figure,"Surface")!=null&&Property(Field(figure,"Visual"),"IsVisible") is true)count++;
            }
            return count;
        });
    }
    private static int ReadOnDrawingThread(ScreenDrawingCanvas canvas,Func<int> read)
    {
        var method=canvas.GetType().GetMethods(Members).SingleOrDefault(candidate=>candidate.Name=="OnDrawingThread"&&candidate.IsGenericMethodDefinition);
        return (int)(method?.MakeGenericMethod(typeof(int)).Invoke(canvas,new object[]{read,0})??0);
    }
    internal static bool HasVisibleDrawing(ScreenDrawingCanvas canvas)
    {
        if(!canvas.IsShowing||canvas.IsDrawingFadedAway)return false;
        if(Field(canvas,"staleWatch") is DrawingScreenWatch watch && !watch.ScopeVisible)return false;
        // Empty containers and closed 3D placeholders can remain allocated. Only
        // visible drawing nodes (or a live model) should keep the Clear button up.
        int renderedUnits=VisibleUnitCount(canvas);
        // Ordinary computer-control tasks can construct visual nodes for previews,
        // targets or app windows. They are not user-clearable ink. Require a
        // confirmed ink mark (or a live 3D drawing) before offering Clear.
        return CodyDrawingControlState.HasContent(canvas.IsShowing,canvas.IsDrawingFadedAway,
            renderedUnits,ModelCount(canvas),canvas.InkedMarkCount);
    }
    private static int VisibleUnitCount(ScreenDrawingCanvas canvas)
    {
        int Count(){
            if(Property(Field(canvas,"painter"),"StageVisual") is Visual root&&!root.IsVisible)return 0;
            var seen=new HashSet<object>(ReferenceEqualityComparer.Instance);
            int Visit(object node){
                if(node==null||!seen.Add(node))return 0;
                for(object ancestor=node;ancestor!=null;ancestor=Field(ancestor,"Parent"))
                    if(Property(Field(ancestor,"Visual"),"IsVisible") is not true)return 0;
                string kind=Field(node,"Kind")?.ToString();
                if(kind is "Stage3D" or "Placeholder")return 0;
                int count=CodyDrawingControlState.IsDrawable(kind)?1:0;
                if(Field(node,"Children") is IEnumerable children)foreach(object child in children)count+=Visit(child);
                return count;
            }
            if(Field(Field(canvas,"painter"),"unitNodes") is not IDictionary units)return 0;
            int count=0;foreach(DictionaryEntry unit in units)count+=Visit(unit.Value);return count;
        }
        return ReadOnDrawingThread(canvas,Count);
    }
    private sealed class DrawingScreenWatch : IDisposable
    {
        private readonly ScreenDrawingCanvas canvas;
        private readonly DisplayInfo display;
        private readonly Action<string> changed;
        private readonly CodyDrawingFollow follow;
        private readonly IDisposable presses;
        private ScreenDrawingStaleWatch stale;
        private IDisposable scrollingInput;
        private Action cancelRearm;
        private int scrollQueued;
        private bool disposed;
        private bool scopeHidden;
        private readonly HashSet<nint> hiddenModels=new();

        internal DrawingScreenWatch(ScreenDrawingCanvas canvas,DisplayInfo display,ScreenCaptureService capture,Action<string> changed)
        {
            this.canvas=canvas;
            this.display=display;
            this.changed=changed;
            if(Property(Field(canvas,"painter"),"StageVisual") is Visual stage)
            {
                stage.Scale=Vector3.One;
                stage.Offset=Vector3.Zero;
                stage.IsVisible=true;
            }
            follow=new CodyDrawingFollow(display,Field(canvas,"screenshotJpeg") as byte[],
                (Vector2)(Field(canvas,"canvasSize")??Vector2.Zero),Post,ResizeSurface,CloseMarks,canvas.ScheduleDrawingUpdate,ClipSurface);
            ApplyScope(ScopeVisible);
            if(CodyDrawingFollow.ContentTrackingEnabled&&follow.Available)
                presses=new PointerInput().WatchPresses(point=>Post(()=>Press(point)));
            Arm();
        }
        private void Post(Action action)=>Invoke(canvas,"PostToDrawingThread",action);
        internal bool ScopeVisible=>follow.ScopeVisible;
        internal bool Hidden=>scopeHidden||!ScopeVisible||follow.Hidden;
        internal bool HasHiddenDrawing=>follow.HasHiddenDrawing||(scopeHidden||!ScopeVisible)&&canvas.InkedMarkCount>0;
        internal void SetGlobal(bool global){follow.Global=global;}
        internal bool RestoreControls { get; private set; }
        internal void ControlsRestored()=>RestoreControls=false;
        private void ApplyScope(bool visible)
        {
            if(!visible)RestoreControls=false;
            else if(scopeHidden)RestoreControls=true;
            scopeHidden=!visible;
            if(Property(Field(canvas,"painter"),"StageVisual") is Visual stage)stage.IsVisible=visible;
            if(!visible) { Invoke(Field(canvas,"cardHandles"),"Hide"); Invoke(Field(canvas,"buttons"),"SetTemporarilyHidden",true); }
            else if(RestoreControls)Invoke(Field(canvas,"buttons"),"SetTemporarilyHidden",false);
            // Detached model surfaces have their own native windows. Keep their
            // internal IsShown state intact, so rendering cannot reopen them.
            object painter=Field(canvas,"painter"),figures=Property(painter,"Figures")??Field(painter,"Figures");
            var live=new HashSet<nint>();
            if(Field(figures,"stages") is IDictionary stages)foreach(DictionaryEntry entry in stages)
            {
                object handle=Field(entry.Value,"Handle");
                if(Property(handle,"Handle") is not nint hwnd||Property(handle,"IsShown") is not true)continue;
                live.Add(hwnd);
                if(!visible&&IsWindowVisible(hwnd)){hiddenModels.Add(hwnd);ShowWindow(hwnd,0);}
                else if(visible&&hiddenModels.Remove(hwnd))ShowWindow(hwnd,4);
            }
            hiddenModels.IntersectWith(live);
        }
        internal Vector2 Offset=>follow.Offset;
        internal bool CanContinue(ScreenCaptureFrame frame)=>follow.CanContinue(frame);
        internal object Inspect()=>follow.Inspect();
        private RectD? contentClip;
        private CompositionRectangleGeometry contentClipGeometry;
        private void ClipSurface(RectD? bounds)
        {
            if(bounds==contentClip)return;
            if(Property(Field(canvas,"painter"),"StageVisual") is not Visual stage)return;
            contentClip=bounds;
            if(bounds is not {} region){stage.Clip=null;return;}
            if(contentClipGeometry==null)
            {
                contentClipGeometry=stage.Compositor.CreateRectangleGeometry();
                stage.Clip=stage.Compositor.CreateGeometricClip(contentClipGeometry);
            }
            var original=display.BoundsPx;
            contentClipGeometry.Offset=new Vector2((float)((region.X-original.X)/display.Scale),(float)((region.Y-original.Y)/display.Scale));
            contentClipGeometry.Size=new Vector2((float)(region.Width/display.Scale),(float)(region.Height/display.Scale));
            if(stage.Clip==null)stage.Clip=stage.Compositor.CreateGeometricClip(contentClipGeometry);
        }
        private void Arm()
        {
            stale=new ScreenDrawingStaleWatch(display,Fire);
            follow.InputWatchRearmed();
        }
        private void Scroll()
        {
            follow.ScreenChanged("scroll");
            follow.Tick();
            cancelRearm?.Invoke();
            cancelRearm=canvas.ScheduleDrawingUpdate(350,RearmAfterScroll);
        }
        private void RearmAfterScroll()
        {
            cancelRearm=null;
            if(disposed)return;
            if(follow.IsMoving)
            {
                cancelRearm=canvas.ScheduleDrawingUpdate(100,RearmAfterScroll);
                return;
            }
            scrollingInput?.Dispose();scrollingInput=null;
            Arm();
        }
        private void ResizeSurface(RectD bounds)
        {
            if (Field(canvas,"overlay") is not {} overlay ||
                Property(Field(canvas,"painter"),"StageVisual") is not Visual stage) return;
            var rect = new RectInt32((int)bounds.X, (int)bounds.Y, (int)bounds.Width, (int)bounds.Height);
            Invoke(overlay,"Reframe",rect);
            double currentScale = Convert.ToDouble(Property(overlay,"RasterizationScale"));
            if (currentScale <= 0) return;
            var original = display.BoundsPx;
            float scale = (float)(display.Scale / currentScale);
            stage.Scale = new Vector3(scale, scale, 1);
            stage.Offset = new Vector3((float)((original.X - bounds.X) / currentScale),
                (float)((original.Y - bounds.Y) / currentScale), 0);
        }
        internal void Fire(string reason)=>Post(()=>{
            if(disposed||!canvas.IsShowing||canvas.IsDrawingFadedAway)return;
            stale?.Dispose();
            if(reason=="scroll"&&follow.TracksContent)
            {
                if(scrollingInput==null)
                    scrollingInput=new ClickyTakeBackWatch((kind,point)=>
                    {
                        if(kind!=ClickyTakeBackWatch.Kind.Wheel||!display.BoundsPx.Contains(point)||
                            Interlocked.Exchange(ref scrollQueued,1)!=0)return;
                        Post(()=>
                        {
                            Volatile.Write(ref scrollQueued,0);
                            if(!disposed&&follow.OwnerForeground)Scroll();
                        });
                    });
                Scroll();
                if(follow.OwnerForeground&&!canvas.IsStreamingNarration&&ModelCount(canvas)==0&&
                    Field(canvas,"UserActedOnScreen") is EventHandler<string> scrolled)
                    Invoke(canvas,"Raise",(Action)(()=>scrolled(canvas,"scroll")));
                return;
            }
            cancelRearm?.Invoke();cancelRearm=null;
            scrollingInput?.Dispose();scrollingInput=null;
            if(!CodyDrawingFollow.ContentTrackingEnabled && reason == "scroll")
            {
                Arm();
                return;
            }
            if(CodyEngineBridge.EngineMode || follow.Available || canvas.DrawsPicture)
            {
                follow.ScreenChanged(reason);
                Refresh();
                if((!follow.Available||follow.OwnerForeground)&&!canvas.IsStreamingNarration&&(reason is "click" or "scroll")&&
                    ModelCount(canvas)==0&&
                    Field(canvas,"UserActedOnScreen") is EventHandler<string> userActed)
                    Invoke(canvas,"Raise",(Action)(()=>userActed(canvas,reason)));
                Arm();
                return;
            }
            changed(reason);
        });
        private void Press(PointD point)
        {
            if(disposed||!canvas.IsShowing||ClickyDriveState.IsDrivingNow)return;
            if(follow.Press(point) is int id)
                CloseMarks([id]);
        }
        private void CloseMarks(int[] ids)=>Invoke(Field(canvas,"engine"),"CloseCard",(object)ids);

        internal bool Refresh()
        {
            ApplyScope(ScopeVisible);
            if(!follow.Available&&!follow.Global)return scopeHidden;
            var script=Field(Field(canvas,"engine"),"canvas");
            var read=script?.GetType().GetMethod("InvokeMethod",[typeof(string),typeof(object[])]);
            var painter=Field(canvas,"painter");
            if(read?.Invoke(script,["codyScreenMarks",Array.Empty<object>()]) is string json &&
                Field(painter,"unitNodes") is IDictionary units)
            {
                var glows=Field(painter,"glowNodesByUnit") as IDictionary;
                using var document=JsonDocument.Parse(json);
                var visible=new List<(int Id,string Role,RectD Box,Visual[] Units)>();
                var retained=new HashSet<int>();
                foreach(var item in document.RootElement.EnumerateArray())
                {
                    retained.Add(item.GetProperty("id").GetInt32());
                    var box=item.GetProperty("bounds").EnumerateArray().Select(value=>value.GetDouble()).ToArray();
                    var ids=item.GetProperty("units").EnumerateArray().Select(value=>value.GetInt32()).ToArray();
                    var nodes=ids.Select(id=>units[id]).Where(node=>node!=null).ToHashSet(ReferenceEqualityComparer.Instance);
                    var visuals=nodes.Select(node=>{
                        var parent=Field(node,"Parent");
                        return Field(parent,"Kind")?.ToString()=="MaskedContainer" &&
                            Field(parent,"Children") is IEnumerable children && children.Cast<object>().All(nodes.Contains)
                            ? Field(parent,"Visual") : Field(node,"Visual");
                    }).Concat(ids.Select(id=>Field(glows?[id],"Visual"))).OfType<Visual>().Distinct().ToArray();
                    if(box.Length!=4||box[2]<=box[0]||box[3]<=box[1]||visuals.Length==0)continue;
                    visible.Add((item.GetProperty("id").GetInt32(),item.GetProperty("role").GetString(),
                        new RectD(box[0],box[1],box[2]-box[0],box[3]-box[1]),visuals));
                }
                follow.Sync(visible, canvas.IsStreamingNarration, retained);
            }
            follow.Tick();
            return scopeHidden||!canvas.DrawsPicture&&(follow.Hidden||follow.Moved);
        }
        public void Dispose()
        {
            disposed=true;
            stale?.Dispose();
            cancelRearm?.Invoke();cancelRearm=null;
            scrollingInput?.Dispose();scrollingInput=null;
            presses?.Dispose();
            follow.Dispose();
        }
    }
    internal static IDisposable WatchScreen(ScreenDrawingCanvas canvas,DisplayInfo display,ScreenCaptureService capture,Action<string> changed)
        =>new DrawingScreenWatch(canvas,display,capture,changed);
    internal static bool CanContinue(ScreenDrawingCanvas canvas,ScreenCaptureFrame frame)
        =>Field(canvas,"staleWatch") is not DrawingScreenWatch watch||
            ReadOnDrawingThread(canvas,()=>watch.CanContinue(frame)?1:0)==1;
    internal static bool HasRetainedDrawing(ScreenDrawingCanvas canvas) =>
        HasVisibleDrawing(canvas) || Field(canvas,"staleWatch") is DrawingScreenWatch watch &&
        ReadOnDrawingThread(canvas,()=>watch.HasHiddenDrawing?1:0)==1;
    internal static Task<object> SetScope(AppHost host,bool global)
    {
        var drawings=host.Real.DrawingCanvases;
        var canvas=drawings.LastOrDefault(HasVisibleDrawing)??drawings.LastOrDefault(item=>item.IsShowing&&!item.IsDrawingFadedAway&&(item.InkedMarkCount>0||ModelCount(item)>0));
        if(canvas==null)throw new InvalidOperationException("There is no drawing to change. Ask Cody to draw something first.");
        var result=new TaskCompletionSource<object>(TaskCreationOptions.RunContinuationsAsynchronously);
        Invoke(canvas,"PostToDrawingThread",(Action)(()=>{
            try{
                if(Field(canvas,"staleWatch") is not DrawingScreenWatch watch)throw new InvalidOperationException("This drawing has no app binding.");
                watch.SetGlobal(global);
                // Restore handles through the same path as a foreground change.
                Refresh(canvas);
                result.TrySetResult(new { global });
            }catch(Exception ex){result.TrySetException(ex.GetBaseException());}
        }));
        return result.Task.WaitAsync(TimeSpan.FromSeconds(5));
    }
    internal static void ScreenChangeForTest(AppHost host,string reason)=>Invoke(Field(host.Real.Canvas,"staleWatch"),"Fire",reason);
    internal static void PressForTest(AppHost host,PointD point)
    {
        var canvas=host.Real.Canvas;
        Invoke(canvas,"PostToDrawingThread",(Action)(()=>Invoke(Field(canvas,"staleWatch"),"Press",point)));
    }
    internal static void Tick(AppHost host)
    {
        var drawings=host.Real.DrawingCanvases.Where(canvas=>canvas.IsShowing&&!canvas.IsDrawingFadedAway).ToArray();
        // Even hidden drawings need to be refreshed so they can reappear when
        // their original window is restored, without re-drawing from scratch.
        foreach(var canvas in drawings)Refresh(canvas);
        var latest=drawings.LastOrDefault(HasVisibleDrawing);
        if(latest==null)
        {
            // Native composition can report zero visible nodes between incremental
            // drawing frames. Do not destroy/recreate the Clear HUD on that single
            // transient result: it causes a noticeable flash every time it fades in.
            var previous=offeredCanvas;
            if(previous!=null&&drawings.Contains(previous))
            {
                int previousGeneration=(int)(Field(previous,"clearGeneration")??-1);
                bool hidden=Field(previous,"staleWatch") is DrawingScreenWatch watch&&
                    ReadOnDrawingThread(previous,()=>watch.Hidden?1:0)==1;
                bool stillInk=previous.InkedMarkCount>0||ModelCount(previous)>0;
                if(CodyDrawingControlState.KeepClearDuringStream(previous.IsStreamingNarration,
                    previous.IsShowing,previous.IsDrawingFadedAway,
                    previousGeneration==offeredGeneration,stillInk,hidden))
                    return;
            }
            offeredCanvas=null;
            offeredGeneration=-1;
            host.Lessons?.HideDrawingControls();
            return;
        }
        int generation=(int)(Field(latest,"clearGeneration")??-1);
        host.Lessons?.ShowGeneratingControls(latest!=offeredCanvas||generation!=offeredGeneration,latest);
        offeredCanvas=latest;
        offeredGeneration=generation;
    }
    private static void Refresh(ScreenDrawingCanvas canvas)
    {
        var state=refreshStates.GetValue(canvas,_=>new RefreshState());
        if(Interlocked.Exchange(ref state.Queued,1)!=0)return;
        try{Invoke(canvas,"PostToDrawingThread",(Action)(()=>{
            try{
                if(!canvas.IsShowing||canvas.IsDrawingFadedAway)return;
                object controls=Field(canvas,"cardHandles");
                var watch=Field(canvas,"staleWatch") as DrawingScreenWatch;
                if(watch!=null&&watch.Refresh())
                {
                    Invoke(controls,"Hide");
                    return;
                }
                if(!HasVisibleDrawing(canvas))return;
                if(!canvas.IsStreamingNarration&&watch?.RestoreControls!=true)return;
                Invoke(controls,"Refresh");
                watch?.ControlsRestored();
                CodyModelViewport.Refresh(canvas);
                if(Field(controls,"handles") is IEnumerable handles)foreach(object handle in handles)Invoke(handle,"SetRevealed",true,false);
            }catch(Exception ex){error=ex.GetBaseException().Message;}
            finally{Volatile.Write(ref state.Queued,0);}
        }));}catch(Exception ex){Volatile.Write(ref state.Queued,0);error=ex.GetBaseException().Message;}
    }
    internal static void CloseForTest(AppHost host)=>Invoke(host.Real.Canvas,"SimulateCard",-1,"close",0f,0f);
    internal static Task<object> CardDropForTest(AppHost host,double dx=0,double dy=0)
    {
        var result=new TaskCompletionSource<object>(TaskCreationOptions.RunContinuationsAsynchronously);
        var canvas=host.Real.Canvas;
        Invoke(canvas,"PostToDrawingThread",(Action)(()=>{
            try{
                object engine=Field(canvas,"engine"),painter=Field(canvas,"painter"),controls=Field(canvas,"cardHandles");
                object card=((IEnumerable)InvokeResult(engine,"DraggableCards")).Cast<object>().First();
                if(dx!=0||dy!=0){
                    int[] ids=(int[])Property(card,"Units");
                    Invoke(painter,"BeginCardDrag",ids);
                    Invoke(painter,"MoveCardDrag",new Vector2((float)dx,(float)dy));
                    var dragType=controls.GetType().GetNestedType("Drag",BindingFlags.NonPublic);
                    object drag=Activator.CreateInstance(dragType,true);
                    dragType.GetField("Card",Members).SetValue(drag,card);
                    dragType.GetField("Offset",Members).SetValue(drag,new Vector2((float)dx,(float)dy));
                    controls.GetType().GetField("drag",Members).SetValue(controls,drag);
                    Invoke(controls,"EndDrag");
                    card=((IEnumerable)InvokeResult(engine,"DraggableCards")).Cast<object>().First();
                }
                var nodes=(IDictionary)Field(painter,"unitNodes");
                var origins=new Dictionary<int,Vector2>();
                void Read(object node){
                    if(node==null)return;
                    string kind=Field(node,"Kind")?.ToString();
                    if(CodyDrawingControlState.IsDrawable(kind)&&Field(node,"Unit") is int unit){
                        var point=Vector2.Zero;
                        for(object current=node;current!=null;current=Field(current,"Parent")){
                            var visual=(Visual)Field(current,"Visual");
                            point=point*new Vector2(visual.Scale.X,visual.Scale.Y)+new Vector2(visual.Offset.X,visual.Offset.Y);
                        }
                        origins[unit]=point;
                    }
                    if(Field(node,"Children") is IEnumerable children)foreach(object child in children)Read(child);
                }
                foreach(int id in (int[])Property(card,"Units"))Read(nodes[id]);
                result.TrySetResult(new{box=Property(card,"Box"),origins=origins.Select(item=>new{unit=item.Key,x=item.Value.X,y=item.Value.Y}).ToArray()});
            }catch(Exception ex){result.TrySetException(ex.GetBaseException());}
        }));return result.Task.WaitAsync(TimeSpan.FromSeconds(5));
    }
    private static object InvokeResult(object value,string name)=>value.GetType().GetMethod(name,Members).Invoke(value,null);
    internal static Task ClearTwoDimensional(ScreenDrawingCanvas canvas)
    {
        var result=new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        Invoke(canvas,"PostToDrawingThread",(Action)(()=>{
            try
            {
                if(ModelCount(canvas)==0)canvas.Clear(animated:false);
                else ClearMixedCanvas();
                result.TrySetResult();
            }
            catch(Exception ex)
            {
                result.TrySetException(ex.GetBaseException());
            }
        }));
        return result.Task.WaitAsync(TimeSpan.FromSeconds(5));

        void ClearMixedCanvas()
        {
            // A mixed canvas can contain an independent 3D figure and 2D
            // annotation units. Retire the pointing marks in the engine first.
            Invoke(Field(canvas,"engine"),"DropPointing");
            object painter=Field(canvas,"painter");
            if(Field(painter,"unitNodes") is IDictionary units)
            {
                var drawingUnits=new List<int>();
                foreach(DictionaryEntry unit in units)
                    if(!ContainsFigure(unit.Value)&&(CodyDrawingControlState.IsDrawable(Field(unit.Value,"Kind")?.ToString())||
                        Field(unit.Value,"Children") is IEnumerable))drawingUnits.Add((int)unit.Key);
                foreach(int id in drawingUnits)Invoke(painter,"RemoveUnit",id);
            }
            Invoke(Field(canvas,"caption"),"Hide");
            Invoke(Field(canvas,"buttons"),"Clear");
        }

        static bool ContainsFigure(object node)
            => Field(node,"Kind")?.ToString()=="Stage3D" ||
                Field(node,"Children") is IEnumerable children && children.Cast<object>().Any(ContainsFigure);
    }
    internal static Task<object> Snapshot(AppHost host)
    {
        var result=new TaskCompletionSource<object>(TaskCreationOptions.RunContinuationsAsynchronously);
        var canvas=host.Real.Canvas;
        var drawingDisplays=host.Real.DrawingCanvases.Where(HasVisibleDrawing)
            .Select(drawing=>drawing.DrawingDisplay).ToArray();
        Invoke(canvas,"PostToDrawingThread",(Action)(()=>{
            try{
                int shown=0,revealed=0,closeButtons=0;object controls=Field(canvas,"cardHandles");
                if(Field(controls,"handles") is IEnumerable handles)foreach(object handle in handles){if(Property(handle,"IsShown") is true)shown++;if(Field(handle,"revealed") is true){revealed++;if(Field(Field(handle,"layout"),"Buttons") is IEnumerable buttons)foreach(object button in buttons)if(Field(button,"Item1") is int kind&&kind==0)closeButtons++;}}
                var stage=Property(Field(canvas,"painter"),"StageVisual") as Visual;
                var watch=Field(canvas,"staleWatch") as DrawingScreenWatch;
                result.TrySetResult(new{streaming=canvas.IsStreamingNarration,showing=canvas.IsShowing,visiblePrograms=drawingDisplays.Length,drawingDisplays,renderedUnits=VisibleUnitCount(canvas),models=ModelCount(canvas),clearVisible=host.Lessons?.GeneratingControlsShown??false,shown,revealed,closeButtons,hidden=watch?.Hidden??false,stageVisible=stage?.IsVisible??false,scopeVisible=watch?.ScopeVisible??false,offsetX=watch?.Offset.X??stage?.Offset.X,offsetY=watch?.Offset.Y??stage?.Offset.Y,follow=watch?.Inspect(),error});
            }catch(Exception ex){result.TrySetException(ex.GetBaseException());}
        }));return result.Task;
    }
}
