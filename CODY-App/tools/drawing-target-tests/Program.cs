using HeyClicky;
using HeyClicky.App.Cody;
using static HeyClicky.App.Cody.CodyAccessibilityInput;
void Check(bool condition,string message){if(!condition)throw new Exception(message);Console.WriteLine("PASS: "+message);}
async Task<CodyDrawingTarget.Frame> AwaitLegacyFrame(CodyDrawingLegacyTarget.Document retained,CodyDrawingTarget.Query query,Func<CodyDrawingTarget.Frame,bool> expected)
{
    for(int attempt=0;attempt<100;attempt++)
    {
        var frame=CodyDrawingLegacyTarget.Read(retained,new RectD(0,0,1000,800),[query],()=>true,geometryOnly:true,allowCoverDiscovery:false);
        if(frame!=null&&expected(frame))return frame;
        await Task.Delay(5);
    }
    throw new Exception("The retained page validation did not settle.");
}
if(args.FirstOrDefault()=="--provider-profile")
{
    var profileViewport=new RectD(0,0,1000,800);
    var profileRoot=new LegacyFixture(14,profileViewport);
    var profilePage=profileRoot.Add(new LegacyFixture(15,new RectD(0,40,1000,760),"Profile","https://example.test/profile"));
    var profileImage=profilePage.Add(new LegacyFixture(40,new RectD(200,180,80,80),"Profile image"));
    var profileDocument=new CodyDrawingLegacyTarget.Document(new(profileRoot),new(profilePage),null,profilePage.Url,Firefox:true);
    var initial=CodyDrawingLegacyTarget.Read(profileDocument,profileViewport,[new(1,new RectD(190,170,100,100),null,true)],()=>true);
    var profileAnchor=initial.Targets.Single().Anchor;
    profilePage.StateReads=profilePage.ValueReads=profileImage.LocationReads=0;
    int samples=0;
    var timer=System.Diagnostics.Stopwatch.StartNew();
    while(timer.ElapsedMilliseconds<1100)
    {
        profileImage.Bounds=new RectD(200,180-samples%20,80,80);
        var sample=CodyDrawingLegacyTarget.Read(profileDocument,profileViewport,[new(1,new RectD(190,170,100,100),profileAnchor,false)],()=>true,
            geometryOnly:true,allowCoverDiscovery:false);
        if(sample?.Targets.SingleOrDefault()?.Bounds!=profileImage.Bounds)throw new Exception("Profile lost measured target geometry");
        samples++;await Task.Delay(8);
    }
    for(int attempt=0;attempt<100&&profileDocument.PageGuard.Pending;attempt++)await Task.Delay(2);
    var result=new{kind="deterministic accessibility-provider fixture; not browser FPS",elapsedMs=timer.ElapsedMilliseconds,samples,
        targetPositionReads=profileImage.LocationReads,pageStateReads=profilePage.StateReads,pageValueReads=profilePage.ValueReads};
    var json=System.Text.Json.JsonSerializer.Serialize(result,new System.Text.Json.JsonSerializerOptions{WriteIndented=true});
    if(args.Length>1)File.WriteAllText(args[1],json);
    Console.WriteLine(json);return;
}
var viewport=new RectD(0,0,1000,800);
var root=new UiaElement(50032,viewport);
var tab=root.Add(new UiaElement(50019,new RectD(0,0,200,35),"Same title"));tab.Selected=true;
var secondTab=root.Add(new UiaElement(50019,new RectD(200,0,200,35),"Same title"));
var doc=root.Add(new UiaElement(50030,new RectD(0,40,1000,760),"Same title"));
var image=doc.Add(new UiaElement(50006,new RectD(200,180,80,80),"SocialHub icon"));
var duplicate=doc.Add(new UiaElement(50006,new RectD(200,480,80,80),"SocialHub icon"));
var text=doc.Add(new UiaElement(50020,new RectD(190,275,110,30),"SocialHub"));
var overlay=new UiaElement(50032,viewport,"Drawing overlay");
Automation=new Uia(root,overlay);
var document=await CodyDrawingTarget.Capture(1,viewport,true,()=>true);
Check(document!=null&&ReferenceEquals(document.Element,doc),"document acquisition ignores an overlaid desktop hit target");
var box=new RectD(190,170,100,100);
var first=await CodyDrawingTarget.Read(1,document,viewport,[new(1,box,null,true)],()=>true);
var anchor=first.Targets.Single().Anchor;
Check(anchor!=null&&anchor.Original==image.Bounds&&!anchor.Control&&anchor.Image,"an icon binds to its image, rather than adjacent heading text or a pressable control");
var padded=doc.Add(new UiaElement(50006,new RectD(600,150,180,220),"Speaker photograph with white padding"));
var speakerBox=new RectD(620,200,140,90);
var speaker=await CodyDrawingTarget.Read(1,document,viewport,[new(2,speakerBox,null,true)],()=>true);
var speakerAnchor=speaker.Targets.Single().Anchor;
Check(speakerAnchor!=null&&speakerAnchor.Original==padded.Bounds,"a tight ring around the speaker binds to its padded photograph");
padded.Bounds=new RectD(600,60,180,220);
var speakerMoved=await CodyDrawingTarget.Read(1,document,viewport,[new(2,speakerBox,speakerAnchor,false)],()=>true);
Check(CodyDrawingGeometry.Project(speakerBox,speakerAnchor.Original,speakerMoved.Targets.Single().Bounds.Value)==new RectD(620,110,140,90),"padded-image scrolling preserves the circled object's offset without snapping to the image centre");
Check(!CodyDrawingGeometry.FitsImage(speakerBox,new RectD(0,0,1000,800)),"a page background cannot become the speaker's anchor");
image.Bounds=new RectD(200,90,80,80);duplicate.Bounds=new RectD(200,180,80,80);
var moved=await CodyDrawingTarget.Read(1,document,viewport,[new(1,box,anchor,false)],()=>true);
Check(moved.Targets.Single().Bounds==image.Bounds&&ReferenceEquals(moved.Targets.Single().Anchor,anchor),"scroll follows the original icon even when an identical icon occupies its previous position");
tab.Selected=false;secondTab.Selected=true;
var inactive=await CodyDrawingTarget.Read(1,document,viewport,[new(1,box,anchor,false)],()=>true);
Check(inactive.Targets.Length==0&&!inactive.TabClosed,"same-title tab switch hides without deleting the original tab's anchors");
tab.Selected=true;secondTab.Selected=false;
var restored=await CodyDrawingTarget.Read(1,document,viewport,[new(1,box,anchor,false)],()=>true);
Check(restored.Targets.Single().Bounds==image.Bounds,"returning to the original tab restores the same retained image");
image.Offscreen=true;
var clipped=await CodyDrawingTarget.Read(1,document,viewport,[new(1,box,anchor,false)],()=>true);
Check(clipped.Targets.Single().Bounds==null,"an offscreen image does not leave a fixed-position ring");
image.Offscreen=false;image.Name="Replaced quiz image";await Task.Delay(270);
var replaced=await CodyDrawingTarget.Read(1,document,viewport,[new(1,box,anchor,false)],()=>true);
Check(replaced.Targets.Single().Bounds==null,"recycled image content invalidates its old annotation");
tab.Selected=false;secondTab.Selected=true;root.Children.Remove(tab);
await Task.Delay(1050); // Closed-tab scans are deliberately throttled to once/second.
var closed=await CodyDrawingTarget.Read(1,document,viewport,[new(1,box,anchor,false)],()=>true);
Check(closed.TabClosed,"closing the retained tab retires its drawings");

var legacyRoot=new LegacyFixture(10,viewport);
var legacyTab=legacyRoot.Add(new LegacyFixture(37,new RectD(0,0,200,35),"Same title"));legacyTab.Selected=true;
var legacyDoc=legacyRoot.Add(new LegacyFixture(15,new RectD(0,40,1000,760),"Page","https://example.test/one"));
var legacyImage=legacyDoc.Add(new LegacyFixture(40,new RectD(200,180,80,80),"SocialHub icon"));
var legacyDocument=new CodyDrawingLegacyTarget.Document(new(legacyRoot),new(legacyDoc),new(legacyTab),legacyDoc.Url);
var legacyFirst=CodyDrawingLegacyTarget.Read(legacyDocument,viewport,[new(4,box,null,true)],()=>true);
var legacyAnchor=legacyFirst.Targets.Single().Anchor;
Check(legacyAnchor!=null&&legacyAnchor.Original==legacyImage.Bounds,"MSAA-only image providers bind without a UIA document");
legacyImage.Bounds=new RectD(200,90,80,80);
Check(CodyDrawingLegacyTarget.Read(legacyDocument,viewport,[new(4,box,legacyAnchor,false)],()=>true).Targets.Single().Bounds==legacyImage.Bounds,"MSAA image geometry follows scrolling without rediscovering names");
legacyTab.Selected=false;
Check(CodyDrawingLegacyTarget.Read(legacyDocument,viewport,[new(4,box,legacyAnchor,false)],()=>true).Targets.Length==0,"MSAA hides a drawing when its retained tab is unselected");
legacyTab.Selected=true;legacyDoc.Url="https://example.test/two";
Check(CodyDrawingLegacyTarget.Read(legacyDocument,viewport,[new(4,box,legacyAnchor,false)],()=>true).Targets.Length==0,"MSAA navigation invalidates same-window marks before rendering unrelated content");

legacyTab.Selected=true;legacyDoc.Url=legacyDocument.Url;
LegacyFixture.FreshWrappers=true;
legacyImage.Bounds=new RectD(200,180,80,80);
var proxies=new CodyDrawingLegacyTarget.Document(new(legacyRoot.Proxy()),new(legacyDoc.Proxy()),new(legacyTab.Proxy()),legacyDoc.Url);
var proxyFrame=CodyDrawingLegacyTarget.Read(proxies,viewport,[new(5,box,null,true)],()=>true);
var proxyAnchor=proxyFrame.Targets.Single().Anchor;
Check(proxyAnchor!=null,"fresh MSAA proxy wrappers still bind through their opaque accessible identity");
legacyImage.Bounds=new RectD(200,90,80,80);
Check(CodyDrawingLegacyTarget.Read(proxies,viewport,[new(5,box,proxyAnchor,false)],()=>true).Targets.Single().Bounds==legacyImage.Bounds,"the retained proxy follows live geometry instead of storing a rectangle snapshot");
legacyDoc.IdentityEpoch++;
Check(CodyDrawingLegacyTarget.Read(proxies,viewport,[new(5,box,proxyAnchor,false)],()=>true).Targets.Single().Bounds==legacyImage.Bounds,"a retained document proxy refreshes its opaque identity after native rehosting");
legacyImage.Bounds=new RectD(200,180,80,80);legacyDoc.CoarseHit=true;
Check(CodyDrawingLegacyTarget.Read(proxies,viewport,[new(6,box,null,true)],()=>true).Targets.Single().Anchor!=null,"coarse MSAA document hits descend the owner's actual children");
legacyDoc.CoarseHit=false;legacyDoc.ChildIdHit=true;
Check(CodyDrawingLegacyTarget.Read(proxies,viewport,[new(7,box,null,true)],()=>true).Targets.Single().Anchor!=null,"negative browser child IDs resolve to their accessible object");
var otherDoc=new LegacyFixture(15,legacyDoc.Bounds,legacyDoc.Name,legacyDoc.Url);
var wrongIdentity=proxies with{Element=new(otherDoc.Proxy())};
Check(CodyDrawingLegacyTarget.Read(wrongIdentity,viewport,[new(5,box,proxyAnchor,false)],()=>true).Targets.Length==0,"matching names, URL and bounds cannot substitute a different MSAA document identity");

// Firefox may hit-test to a placeholder or its chrome instead of the page.
var firefoxRoot=new LegacyFixture(14,viewport);
firefoxRoot.Add(new LegacyFixture(15,viewport,"Placeholder"));
firefoxRoot.Add(new LegacyFixture(15,viewport,"Browser chrome","chrome://browser/content/browser.xhtml"));
var firefoxPage=firefoxRoot.Add(new LegacyFixture(15,new RectD(0,40,1000,760),"Same title","https://example.test/one"));
var firefoxImage=firefoxPage.Add(new LegacyFixture(40,new RectD(200,180,80,80),"Speaker"));
var fixedHeader=new LegacyFixture(41,new RectD(0,40,1000,100),"Fixed site header");fixedHeader.Parent=firefoxPage;firefoxPage.Children.Insert(0,fixedHeader);
firefoxPage.CoarseHit=true;
var firefoxDocument=new CodyDrawingLegacyTarget.Document(new(firefoxRoot.Proxy()),new(firefoxPage.Proxy()),null,firefoxPage.Url,Firefox:true);
var firefoxFrame=CodyDrawingLegacyTarget.Read(firefoxDocument,viewport,[new(8,box,null,true)],()=>true);
var firefoxAnchor=firefoxFrame.Targets.Single().Anchor;
Check(firefoxAnchor!=null,"Firefox placeholders and browser chrome do not invalidate a real page anchor");
Check(firefoxRoot.FocusReads==0,"retained Firefox content validates its live container without walking browser focus on every sample");
Check(firefoxFrame.Viewport==new RectD(0,140,1000,660),"a separate edge header trims the content clip");
firefoxImage.Bounds=new RectD(200,90,80,80);
Check(CodyDrawingLegacyTarget.Read(firefoxDocument,viewport,[new(8,box,firefoxAnchor,false)],()=>true).Targets.Single().Bounds==firefoxImage.Bounds,
    "an available Firefox page anchor follows the original element's geometry");
Check(CodyDrawingLegacyTarget.Read(firefoxDocument,viewport,[new(8,box,firefoxAnchor,false)],()=>true).Viewport==new RectD(0,140,1000,660),
    "a fixed header retains its content clip while the target moves");
var covered=CodyDrawingLegacyTarget.Read(firefoxDocument,viewport,[new(8,box,firefoxAnchor,false)],()=>true,geometryOnly:true).Targets.Single();
Check(!covered.Covered&&covered.Bounds==firefoxImage.Bounds,
    "a ring partly crossing a fixed header retains its visible portion");
Check(covered.Bounds!=null,"covered targets retain measured geometry so inertia tracking does not fall back to idle");
firefoxImage.Bounds=new RectD(200,45,80,80);
Check(CodyDrawingLegacyTarget.Read(firefoxDocument,viewport,[new(8,box,firefoxAnchor,false)],()=>true,geometryOnly:true).Targets.Single().Covered,
    "an outline completely behind a fixed header hides");
fixedHeader.Bounds=new RectD(0,-100,1000,100);
await Task.Delay(140);
int beforeHeaderRefresh=firefoxPage.HitReads;
var movingHeader=CodyDrawingLegacyTarget.Read(firefoxDocument,viewport,[new(8,box,firefoxAnchor,false)],()=>true,
    geometryOnly:true,allowCoverDiscovery:false);
Check(movingHeader.Viewport==firefoxPage.Bounds&&firefoxPage.HitReads==beforeHeaderRefresh,
    "known header geometry refreshes during motion without broad page hit tests");
Check(CodyDrawingLegacyTarget.Read(firefoxDocument,viewport,[new(8,box,firefoxAnchor,false)],()=>true).Viewport==firefoxPage.Bounds,
    "a scrolling header leaving the page does not retain an invisible exclusion strip");
var carouselRoot=new LegacyFixture(14,viewport);
var carouselPage=carouselRoot.Add(new LegacyFixture(15,new RectD(0,40,1000,760),"Products","https://example.test/products"));
var carousel=carouselPage.Add(new LegacyFixture(20,new RectD(0,40,1000,300),"Product carousel"));
var glasses=carousel.Add(new LegacyFixture(40,new RectD(200,80,80,80),"Smart glasses"));
var carouselDocument=new CodyDrawingLegacyTarget.Document(new(carouselRoot),new(carouselPage),null,carouselPage.Url,Firefox:true);
var carouselBox=new RectD(190,70,100,100);
var carouselFrame=CodyDrawingLegacyTarget.Read(carouselDocument,viewport,[new(99,carouselBox,null,true)],()=>true);
Check(carouselFrame.Targets.Single().Anchor!=null&&carouselFrame.Viewport==carouselPage.Bounds&&!carouselFrame.Targets.Single().Covered,
    "Amazon-style product carousels containing the circled glasses cannot become occluding headers");
carousel.Bounds=new RectD(0,10,1000,300);glasses.Bounds=new RectD(200,50,80,80);
Check(CodyDrawingLegacyTarget.Read(carouselDocument,viewport,[new(99,carouselBox,carouselFrame.Targets.Single().Anchor,false)],()=>true).Viewport==carouselPage.Bounds,
    "scrolling the carousel preserves the page edge instead of hiding its products behind a false header");
carouselDocument.CoversCaptured=false;carouselPage.ThrowOnHit=true;
int priorDiscoveries=carouselDocument.CoverDiscoveries;
glasses.Bounds=new RectD(200,45,80,80);
var movingCarousel=CodyDrawingLegacyTarget.Read(carouselDocument,viewport,[new(99,carouselBox,carouselFrame.Targets.Single().Anchor,false)],()=>true,
    geometryOnly:true,allowCoverDiscovery:false);
Check(movingCarousel.Targets.Single().Bounds==glasses.Bounds&&carouselDocument.CoverDiscoveries==priorDiscoveries&&!carouselDocument.CoversCaptured,
    "motion samples update the retained target without running or falsely completing pending header discovery");
CodyDrawingLegacyTarget.Read(carouselDocument,viewport,[new(99,carouselBox,carouselFrame.Targets.Single().Anchor,false)],()=>true,
    geometryOnly:true,discoveryValid:()=>false);
Check(!carouselDocument.CoversCaptured&&carouselDocument.CoverDiscoveries==priorDiscoveries,
    "a new scroll can cancel pending cover discovery without publishing an incomplete header result");
carouselPage.ThrowOnHit=false;carouselDocument.NextCoverDiscovery=0;
CodyDrawingLegacyTarget.Read(carouselDocument,viewport,[new(99,carouselBox,carouselFrame.Targets.Single().Anchor,false)],()=>true);
Check(carouselDocument.CoversCaptured&&carouselDocument.CoverDiscoveries>priorDiscoveries,
    "deferred header discovery resumes after movement settles");
int settledHits=carouselPage.HitReads;carouselDocument.NextCoverDiscovery=0;
CodyDrawingLegacyTarget.Read(carouselDocument,viewport,[new(99,carouselBox,carouselFrame.Targets.Single().Anchor,false)],()=>true);
Check(carouselPage.HitReads==settledHits,"an excluded product carousel is not searched repeatedly while idle");
await Task.Delay(30);
using(var enteredGuard=new ManualResetEventSlim())
using(var releaseGuard=new ManualResetEventSlim())
{
    try
    {
        carouselDocument.PageGuard.Refresh(()=>{enteredGuard.Set();releaseGuard.Wait(2000);return(false,"document offscreen");},()=>true);
        Check(enteredGuard.Wait(1000),"page validation runs on its independent worker");
        glasses.Bounds=new RectD(200,55,80,80);
        var timed=System.Diagnostics.Stopwatch.StartNew();
        var duringGuard=CodyDrawingLegacyTarget.Read(carouselDocument,viewport,[new(99,carouselBox,carouselFrame.Targets.Single().Anchor,false)],()=>true,
            geometryOnly:true,allowCoverDiscovery:false);
        Check(timed.ElapsedMilliseconds<100&&duringGuard.Targets.Single().Bounds==glasses.Bounds,
            "a blocked page-status call cannot block fresh target geometry");
    }
    finally{releaseGuard.Set();}
    for(int i=0;i<100&&carouselDocument.PageGuard.Pending;i++)await Task.Delay(5);
    Check(CodyDrawingLegacyTarget.Read(carouselDocument,viewport,[new(99,carouselBox,carouselFrame.Targets.Single().Anchor,false)],()=>true,
        geometryOnly:true,allowCoverDiscovery:false).Targets.Length==0,
        "a completed inactive-page check hides ink on the following geometry sample");
}
// A stalled safety check must not masquerade as a confirmed tab change. The
// follow loop can hide ink and retain its cheap path until validation returns.
var pendingRoot=new LegacyFixture(14,viewport);
var pendingPage=pendingRoot.Add(new LegacyFixture(15,new RectD(0,40,1000,760),"Pending","https://example.test/pending"));
var pendingImage=pendingPage.Add(new LegacyFixture(40,new RectD(200,180,80,80),"Pending image"));
var pendingDocument=new CodyDrawingLegacyTarget.Document(new(pendingRoot),new(pendingPage),null,pendingPage.Url,Firefox:true);
var pendingFirst=CodyDrawingLegacyTarget.Read(pendingDocument,viewport,[new(100,box,null,true)],()=>true);
using(var validationStarted=new ManualResetEventSlim())
using(var validationRelease=new ManualResetEventSlim())
{
    try
    {
        pendingDocument.PageGuard.Refresh(()=>{validationStarted.Set();validationRelease.Wait(3000);return(true,"active");},()=>true,0);
        Check(validationStarted.Wait(1000),"the page-delay regression actually blocks a validation worker");
        await Task.Delay(800);
        var delayed=CodyDrawingLegacyTarget.Read(pendingDocument,viewport,[new(100,box,pendingFirst.Targets.Single().Anchor,false)],()=>true,
            geometryOnly:true,allowCoverDiscovery:false);
        Check(delayed is{Unverified:true,TabClosed:false}&&delayed.Targets.Length==0,
            "expired validation hides ink without reporting a different document or closed tab");
    }
    finally{validationRelease.Set();}
    for(int attempt=0;attempt<100&&pendingDocument.PageGuard.Pending;attempt++)await Task.Delay(5);
    pendingImage.Bounds=new RectD(200,150,80,80);
    var recovered=CodyDrawingLegacyTarget.Read(pendingDocument,viewport,[new(100,box,pendingFirst.Targets.Single().Anchor,false)],()=>true,
        geometryOnly:true,allowCoverDiscovery:false);
    Check(recovered is{Unverified:false}&&recovered.Targets.Single().Bounds==pendingImage.Bounds,
        "a slow page check recovers the same retained target without rediscovery");
}
fixedHeader.Bounds=new RectD(0,40,1000,100);
firefoxImage.Bounds=new RectD(200,250,80,80);
await AwaitLegacyFrame(firefoxDocument,new(8,box,firefoxAnchor,false),frame=>frame.Targets.Length>0);
Check(CodyDrawingLegacyTarget.Read(firefoxDocument,viewport,[new(8,box,firefoxAnchor,false)],()=>true,geometryOnly:true).Targets.Single().Bounds==firefoxImage.Bounds,
    "the fast geometry path restores the same target after it clears a fixed header");
firefoxPage.Hidden=true;
Check((await AwaitLegacyFrame(firefoxDocument,new(8,box,firefoxAnchor,false),frame=>frame.Targets.Length==0&&firefoxDocument.Status=="document offscreen")).Targets.Length==0,
    "fast geometry reads still hide an inactive Firefox document immediately");
firefoxPage.Hidden=false;firefoxPage.Url="https://example.test/navigation";
Check((await AwaitLegacyFrame(firefoxDocument,new(8,box,firefoxAnchor,false),frame=>frame.Targets.Length==0&&firefoxDocument.Status=="document URL changed")).Targets.Length==0,
    "navigation invalidates ink even between full document-identity checks");
firefoxPage.Url=firefoxDocument.Url;
await AwaitLegacyFrame(firefoxDocument,new(8,box,firefoxAnchor,false),frame=>frame.Targets.Length>0);
firefoxRoot.Children.Remove(firefoxPage);
Check(CodyDrawingLegacyTarget.Read(firefoxDocument,viewport,[new(8,box,firefoxAnchor,false)],()=>true)==null,
    "a Firefox placeholder-only frame means the content provider is unavailable");
firefoxRoot.Add(new LegacyFixture(15,firefoxPage.Bounds,firefoxPage.Name,firefoxPage.Url));
Check(CodyDrawingLegacyTarget.Read(firefoxDocument,viewport,[new(8,box,firefoxAnchor,false)],()=>true).Targets.Length==0,
    "a different Firefox content document with the same title and URL still hides the old ring");

var nestedRoot=new UiaElement(50032,viewport);
var warmingImage=new LegacyFixture(40,new RectD(200,180,80,80));
var warmingAnchor=new CodyDrawingLegacyTarget.Anchor(new(warmingImage),warmingImage.Bounds,false);
warmingImage.Name="Loaded image name";
Check(warmingAnchor.Read()==warmingImage.Bounds,"late initial Firefox name metadata does not invalidate the same retained image");
await Task.Delay(270);warmingImage.Name="A different image";
Check(warmingAnchor.Read()==null,"an established image name changing still invalidates the old annotation");
var asyncImage=new LegacyFixture(40,new RectD(200,180,80,80),"Original image");
var asyncAnchor=new CodyDrawingLegacyTarget.Anchor(new(asyncImage),asyncImage.Bounds,false,image:true,asyncValidation:true);
asyncAnchor.Read();await Task.Delay(270);
int deferredNameReads=0,deferredStateReads=0;asyncImage.NameRead=()=>Interlocked.Increment(ref deferredNameReads);
asyncImage.StateRead=()=>Interlocked.Increment(ref deferredStateReads);
Check(asyncAnchor.Read(verifyContent:false)==asyncImage.Bounds,"motion reads retain target geometry while deferring content maintenance");
await Task.Delay(30);
Check(deferredNameReads==0&&deferredStateReads==0,"movement cannot start expensive image-state/name queries on any worker");
asyncImage.StateRead=null;
using(var enteredContent=new ManualResetEventSlim())
using(var releaseContent=new ManualResetEventSlim())
{
    try
    {
        asyncImage.NameRead=()=>{enteredContent.Set();releaseContent.Wait(2000);};
        asyncAnchor.Read();
        Check(enteredContent.Wait(1000),"target content validation runs independently of location reads");
        asyncImage.Bounds=new RectD(200,130,80,80);
        var timer=System.Diagnostics.Stopwatch.StartNew();
        Check(asyncAnchor.Read()==asyncImage.Bounds&&timer.ElapsedMilliseconds<100,
            "a blocked image-name query cannot freeze target movement");
        asyncImage.Name="Replacement image";
    }
    finally{releaseContent.Set();asyncImage.NameRead=null;}
    for(int i=0;i<100&&asyncAnchor.Read()!=null;i++)await Task.Delay(5);
    Check(asyncAnchor.Read()==null,"completed content replacement invalidates the retained anchor");
    asyncImage.Name="Original image";await Task.Delay(270);asyncAnchor.Read();await Task.Delay(20);
    Check(asyncAnchor.Read()==null,"a recycled target cannot resurrect its old annotation by restoring its old label");
}
// A graphic inside an action must inherit its click-dismiss semantics, while
// an ordinary photograph remains a non-interactive annotation.
tab.Selected=true;secondTab.Selected=false;
var iconButton=doc.Add(new UiaElement(50000,new RectD(700,450,100,80),"Icon button"));
iconButton.Add(new UiaElement(50006,new RectD(710,460,80,60),"Button icon"));
var iconBox=new RectD(700,450,100,80);
var iconFrame=await CodyDrawingTarget.Read(1,document,viewport,[new(20,iconBox,null,true)],()=>true);
Check(iconFrame.Targets.Single().Anchor is { Control:true } actionAnchor&&actionAnchor.Original==iconButton.Bounds,
    "an image inside a UIA button binds to the actionable button for click dismissal");
var legacyButton=legacyDoc.Add(new LegacyFixture(43,new RectD(700,450,100,80),"Icon button"));
legacyButton.Add(new LegacyFixture(40,new RectD(710,460,80,60),"Button icon"));
var legacyIcon=CodyDrawingLegacyTarget.Read(legacyDocument,viewport,[new(21,iconBox,null,true)],()=>true);
Check(legacyIcon.Targets.Single().Anchor is { Control:true } legacyAction&&legacyAction.Original==legacyButton.Bounds,
    "an image inside an MSAA button inherits the button's click-dismiss behavior");
var chromeDocument=nestedRoot.Add(new UiaElement(50030,viewport,"Browser chrome"));
var contentDocument=chromeDocument.Add(new UiaElement(50030,new RectD(0,40,1000,760),"Actual page"));
Automation=new Uia(nestedRoot,overlay);
var nested=await CodyDrawingTarget.Capture(1,viewport,true,()=>true);
Check(nested!=null&&ReferenceEquals(nested.Element,contentDocument),"nested browser content wins over its surrounding chrome document");

// Explorer exposes a virtualized item collection, not a browser document.
var folderRoot=new UiaElement(50032,viewport);
var folderTab=folderRoot.Add(new UiaElement(50019,new RectD(0,0,160,35),"Files"));folderTab.Selected=true;
var folderView=folderRoot.Add(new UiaElement(50008,new RectD(150,80,850,720),"Items view"));
var fileItem=folderView.Add(new UiaElement(50007,new RectD(180,180,800,40),"Original.txt"));
var fileMark=new RectD(190,184,130,32);
Automation=new Uia(folderRoot,overlay);
var folderDocument=await CodyDrawingTarget.Capture(1,viewport,false,()=>true,collection:true);
Check(folderDocument is {Collection:true}&&ReferenceEquals(folderDocument.Element,folderView),
    "Explorer binds its item collection without requiring a Document control");
var fileFrame=await CodyDrawingTarget.Read(1,folderDocument,viewport,[new(30,fileMark,null,true)],()=>true);
var fileAnchor=fileFrame.Targets.Single().Anchor;
Check(fileAnchor is {Control:true},"a circle around a filename binds its containing file row");
fileItem.Bounds=new RectD(180,100,800,40);
var fileMoved=await CodyDrawingTarget.Read(1,folderDocument,viewport,[new(30,fileMark,fileAnchor,false)],()=>true);
Check(fileMoved.Targets.Single().Bounds==fileItem.Bounds,"file annotations follow measured Explorer scroll geometry");
fileItem.Offscreen=true;
Check((await CodyDrawingTarget.Read(1,folderDocument,viewport,[new(30,fileMark,fileAnchor,false)],()=>true)).Targets.Single().Bounds==null,
    "an unrealized offscreen file hides its annotation");
var realized=folderView.Add(new UiaElement(50007,new RectD(180,180,800,40),"Original.txt"));
Check((await CodyDrawingTarget.Read(1,folderDocument,viewport,[new(30,fileMark,fileAnchor,false)],()=>true)).Targets.Single().Bounds==realized.Bounds,
    "scrolling back restores the same uniquely named file after Explorer recreates its UIA object");
CodyExplorerContext.CurrentLocation="C:\\another-folder";
Check((await CodyDrawingTarget.Read(1,folderDocument,viewport,[new(30,fileMark,fileAnchor,false)],()=>true)).Targets.Length==0,
    "an identical filename in a different folder cannot inherit the old circle");
CodyExplorerContext.CurrentLocation="C:\\fixture";folderTab.Selected=false;
Check((await CodyDrawingTarget.Read(1,folderDocument,viewport,[new(30,fileMark,fileAnchor,false)],()=>true)).Targets.Length==0,
    "Explorer tab switches hide the retained folder's annotations");
folderTab.Selected=true;realized.Offscreen=true;
folderView.Add(new UiaElement(50007,new RectD(180,180,800,40),"Original.txt"));
folderView.Add(new UiaElement(50007,new RectD(180,220,800,40),"Original.txt"));
Check((await CodyDrawingTarget.Read(1,folderDocument,viewport,[new(30,fileMark,fileAnchor,false)],()=>true)).Targets.Single().Bounds==null,
    "ambiguous displayed filenames cannot substitute a different file during restoration");
