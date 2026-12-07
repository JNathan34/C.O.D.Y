using HeyClicky.App.Cody;

if(args.Contains("--keywords"))
{
    Console.Write(CodyWakePhrases.Build(["hey cody","ok cody","okay cody"]));
    return;
}

void Check(bool value,string message)
{
    if(!value)throw new Exception(message);
    Console.WriteLine("PASS: "+message);
}
var hey=CodyWakePhrases.Build(["hey cody"]);
Check(hey.Split('\n',StringSplitOptions.RemoveEmptyEntries).All(line=>line.EndsWith("@HEY_CODY")),
    "pronunciation variants keep the enabled canonical wake phrase");
Check(hey=="▁HE Y ▁CO D Y @HEY_CODY\n",
    "Hey Cody uses the English model's wordpiece vocabulary");
Check(CodyWakePhrases.Build(["cody"])=="",
    "bare Cody never inherits the more permissive long-phrase detector");
Check(CodyWakePhrases.Build([])==""&&CodyWakePhrases.Build(["hey google"])=="",
    "disabled and unknown phrases cannot create wake paths");
Check(CodyWakePhrases.Build(["okay cody"]).Split('\n',StringSplitOptions.RemoveEmptyEntries).All(line=>line.EndsWith("@OKAY_CODY")),
    "Okay variants do not enable an unselected Hey or bare-name alias");
var root=Path.GetFullPath(Path.Combine(AppContext.BaseDirectory,"../../../../../"));
var tokens=File.ReadAllLines(Path.Combine(root,"work/Cody.Engine/BundledResources/wake/english/tokens.txt"))
    .Select(line=>line.Split(' ')[0]).ToHashSet();
var all=CodyWakePhrases.Build(["hey cody","ok cody","okay cody"]);
Check(all.Split('\n',StringSplitOptions.RemoveEmptyEntries).All(line=>
    line.Split(' ').Where(token=>!token.StartsWith('@')).All(tokens.Contains)),
    "every pronunciation token is supported by the shipped acoustic model");
Check(!CodyWakeAudioHealth.Stalled(true,true,5000,4980),
    "continuous silent audio frames keep a healthy wake microphone alive");
Check(CodyWakeAudioHealth.Stalled(true,true,5000,2000),
    "three seconds without delivered audio detects a stalled listener");
Check(!CodyWakeAudioHealth.Stalled(false,true,5000,0)&&!CodyWakeAudioHealth.Stalled(true,false,5000,0),
    "muted/paused microphones and unacknowledged startup cannot trip the stall watchdog");
