param([Parameter(Mandatory=$true)][string]$Folder,[ValidateSet('open','focus','state','scroll','navigate','close')][string]$Action='state',[double]$Percent=0,[string]$NavigateTo='')
$ErrorActionPreference='Stop'
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -TypeDefinition @'
using System;using System.Runtime.InteropServices;
public static class CodyExplorerFixtureWindow {
 [DllImport("user32.dll")]public static extern bool SetForegroundWindow(IntPtr w);
 [DllImport("user32.dll")]public static extern bool ShowWindow(IntPtr w,int c);
 [DllImport("user32.dll")]public static extern bool SetWindowPos(IntPtr w,IntPtr after,int x,int y,int width,int height,uint flags);
 [DllImport("user32.dll")]public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
}
'@
[void][CodyExplorerFixtureWindow]::SetThreadDpiAwarenessContext([IntPtr](-4))
$shell=New-Object -ComObject Shell.Application
function Find-Fixture {
 foreach($entry in $shell.Windows()) {
  try { if($entry.Document.Folder.Self.Path -eq $Folder) { return $entry } } catch { }
 }
}
if($Action -eq 'open') {$shell.Explore($Folder)}
$window=$null
for($i=0;$i -lt 60 -and !$window;$i++) {$window=Find-Fixture;if(!$window){Start-Sleep -Milliseconds 100}}
if(!$window){throw 'Owned Explorer fixture window was not found.'}
$hwnd=[IntPtr]([long]$window.HWND)
if($Action -eq 'close') {$window.Quit();return}
if($Action -eq 'navigate') {$window.Navigate2($NavigateTo);return}
if($Action -in @('open','focus')) {
 [void][CodyExplorerFixtureWindow]::ShowWindow($hwnd,9)
 [void][CodyExplorerFixtureWindow]::SetWindowPos($hwnd,[IntPtr]::Zero,60,80,1400,1100,0x14)
 if(![CodyExplorerFixtureWindow]::SetForegroundWindow($hwnd)){throw 'Windows refused to focus the owned Explorer fixture.'}
 if($Action -eq 'open'){$window.Document.CurrentViewMode=4}
 Start-Sleep -Milliseconds 250
}
$root=[System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
$kind=[System.Windows.Automation.AutomationElement]::ControlTypeProperty
$lists=$root.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.PropertyCondition]::new($kind,[System.Windows.Automation.ControlType]::List))
$view=$null;$area=0
foreach($list in $lists){$r=$list.Current.BoundingRectangle;if(!$list.Current.IsOffscreen -and $r.Width*$r.Height -gt $area){$view=$list;$area=$r.Width*$r.Height}}
if(!$view){throw 'Explorer did not expose its item view.'}
if($Action -eq 'scroll'){
 $pattern=$view.GetCurrentPattern([System.Windows.Automation.ScrollPattern]::Pattern)
 $pattern.SetScrollPercent(-1,$Percent)
 Start-Sleep -Milliseconds 100
}
$items=$view.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.PropertyCondition]::new($kind,[System.Windows.Automation.ControlType]::ListItem))
$target=$null
foreach($item in $items){if($item.Current.Name -eq 'Follow item 005'){$target=$item;break}}
$box=if($target){$r=$target.Current.BoundingRectangle;@{x=$r.X;y=$r.Y;width=$r.Width;height=$r.Height;offscreen=$target.Current.IsOffscreen}}else{$null}
@{window=$hwnd.ToString();target=$box;itemCount=$items.Count} | ConvertTo-Json -Compress -Depth 4
