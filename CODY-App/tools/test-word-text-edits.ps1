$ErrorActionPreference='Stop'
$helperPath=Join-Path $PSScriptRoot '../frontend/original-cody/windows/word-document.ps1'
$source=[IO.File]::ReadAllText($helperPath)
$connection="try {`$word=[Runtime.InteropServices.Marshal]::GetActiveObject('Word.Application')}"
if(!$source.Contains($connection)){throw 'Word helper connection changed; review this isolated test harness.'}
# Only the fixture's private, unsaved Word instance is accessible to this copy.
$helper=[scriptblock]::Create($source.Replace($connection,'try {$word=$testWord}'))
$testWord=$null;$fixtureDoc=$null;$ownsInstance=$false;$script:checks=0
function Check($ok,$name){if(!$ok){throw $name};$script:checks++;Write-Host "PASS $name"}
function InvokeHelper($mode,$plan=$null,$target=$null){
    $payload=@{mode=$mode;plan=$plan;target=$target}
    (& $helper)|ConvertFrom-Json
}
function ResetText([string]$text){
    $fixtureDoc.Content.Text=$text.TrimEnd([char]13)
    $testWord.Selection.SetRange(0,0)
}
function Edit($steps){
    $snapshot=InvokeHelper 'snapshot'
    InvokeHelper 'execute' @{steps=@($steps)} $snapshot.target
}
function Refuse($steps,$name){
    $before=[string]$fixtureDoc.Content.Text
    $failed=$false
    try{Edit $steps|Out-Null}catch{$failed=$true}
    Check ($failed -and [string]$fixtureDoc.Content.Text -ceq $before) $name
}
try{
    $testWord=New-Object -ComObject Word.Application
    if($testWord.Documents.Count -ne 0){throw 'The Word test instance already contains documents. Tests stopped.'}
    $ownsInstance=$true;$testWord.Visible=$false;$testWord.DisplayAlerts=0
    $fixtureDoc=$testWord.Documents.Add()
    ResetText "Alpha beta gamma`rNext paragraph`r"
    $testWord.Selection.SetRange(6,10)
    Edit @(@{type='replace';scope='selection';text='BETA'})|Out-Null
    Check ([string]$fixtureDoc.Content.Text -ceq "Alpha BETA gamma`rNext paragraph`r") 'Selected replacement preserves both sides and following paragraphs'
    $testWord.Selection.SetRange(6,10)
    Edit @(@{type='delete';scope='selection'})|Out-Null
    Check ([string]$fixtureDoc.Content.Text -ceq "Alpha  gamma`rNext paragraph`r") 'Delete selected text only'
    ResetText "First`rSecond`rThird`rFourth`r"
    $fixtureDoc.Paragraphs.Item(2).Range.Style=$fixtureDoc.Styles.Item(-3)
    Edit @(@{type='replace';scope='paragraph';paragraph=2;text='Revised second'})|Out-Null
    Check ([string]$fixtureDoc.Content.Text -ceq "First`rRevised second`rThird`rFourth`r") 'Numbered paragraph rewrite does not merge or append paragraphs'
    Check ($fixtureDoc.Paragraphs.Item(2).Range.Style.NameLocal -eq $fixtureDoc.Styles.Item(-3).NameLocal) 'Rewrite retains the existing paragraph style'
    ResetText "First`rSecond`rThird`rFourth`r"
    Edit @(@{type='delete';scope='paragraph';paragraph=2;through=3})|Out-Null
    Check ([string]$fixtureDoc.Content.Text -ceq "First`rFourth`r") 'Delete a numbered paragraph range'
    ResetText "First`rSecond`rThird`rFourth`r"
    Edit @(@{type='delete';scope='paragraph';paragraph=1},@{type='replace';scope='paragraph';paragraph=3;text='Revised third'})|Out-Null
    Check ([string]$fixtureDoc.Content.Text -ceq "Second`rRevised third`rFourth`r") 'Batched edits keep original paragraph targets after deletion shifts numbering'
    [void]$fixtureDoc.Undo(1)
    Check ([string]$fixtureDoc.Content.Text -ceq "First`rSecond`rThird`rFourth`r") 'One Word Undo restores the entire edit batch'
    Refuse @(@{type='delete';scope='paragraph';paragraph=1},@{type='delete';scope='paragraph';paragraph=99}) 'Invalid later targets are rejected before deleting anything'
    Refuse @(@{type='replace';paragraph=2;text='changed'},@{type='delete';scope='paragraph';paragraph=2}) 'Overlapping text edits leave the document unchanged'
    $testWord.Selection.SetRange(0,0)
    Refuse @(@{type='delete';scope='selection'}) 'An empty selection cannot delete neighbouring text'
    $testWord.Selection.SetRange(0,$fixtureDoc.Content.End)
    Edit @(@{type='delete';scope='selection'})|Out-Null
    Check ([string]$fixtureDoc.Content.Text -ceq "`r") 'Deleting all selected text preserves the final Word paragraph mark'
    ResetText "First`rCurrent`rLast`r"
    $testWord.Selection.SetRange(7,7)
    $snapshot=InvokeHelper 'snapshot'
    Check ($snapshot.context.currentParagraph -eq 2) 'Snapshot identifies the current paragraph for a rewrite'
    Edit @(@{type='replace';scope='paragraph';text='Rewritten current'})|Out-Null
    Check ([string]$fixtureDoc.Content.Text -ceq "First`rRewritten current`rLast`r") 'Rewrite the current paragraph at the caret'
    Edit @(@{type='delete';scope='paragraph'})|Out-Null
    Check ([string]$fixtureDoc.Content.Text -ceq "First`rLast`r") 'Delete the current paragraph at the caret'
    ResetText "Picture text`rKeep this paragraph`r"
    $imagePath=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../frontend/original-cody/assets/brand/cody-64.png'))
    $image=$fixtureDoc.InlineShapes.AddPicture($imagePath,$false,$true,$fixtureDoc.Range(0,0))
    Refuse @(@{type='delete';scope='paragraph';paragraph=1}) 'Deleting a paragraph with an embedded picture is refused'
    Check ($fixtureDoc.InlineShapes.Count -eq 1) 'Refused deletion preserves the embedded picture'
    $image.Delete()
    ResetText "Anchored picture text`rKeep this paragraph`r"
    $image=$fixtureDoc.InlineShapes.AddPicture($imagePath,$false,$true,$fixtureDoc.Range(0,0))
    $shape=$image.ConvertToShape()
    Refuse @(@{type='delete';scope='paragraph';paragraph=1}) 'Deleting a paragraph with a floating picture anchor is refused'
    Check ($fixtureDoc.Shapes.Count -eq 1) 'Refused deletion preserves the floating picture'
    $shape.Delete()
    ResetText "Table follows`r"
    $table=$fixtureDoc.Tables.Add($fixtureDoc.Range(0,0),2,2)
    $testWord.Selection.SetRange($table.Range.Start,$table.Range.End)
    Refuse @(@{type='delete';scope='selection'}) 'Deleting across table cell boundaries is refused'
    $table.Delete()
    ResetText "Field here`r"
    $field=$fixtureDoc.Fields.Add($fixtureDoc.Range(0,0),31)
    $testWord.Selection.SetRange(0,$fixtureDoc.Content.End-1)
    Refuse @(@{type='delete';scope='selection'}) 'Deleting text containing a Word field is refused'
    Check ($fixtureDoc.Fields.Count -eq 1) 'Refused deletion preserves the Word field'
    ResetText "Original`r"
    $snapshot=InvokeHelper 'snapshot'
    $fixtureDoc.Range(0,8).Text='User edit'
    $failed=$false;try{InvokeHelper 'execute' @{steps=@(@{type='delete';scope='paragraph';paragraph=1})} $snapshot.target|Out-Null}catch{$failed=$true}
    Check ($failed -and [string]$fixtureDoc.Content.Text -ceq "User edit`r") 'A stale document snapshot cannot overwrite a later user edit'
    ResetText "Keep this question?`r"
    $testWord.Selection.SetRange($fixtureDoc.Content.End-1,$fixtureDoc.Content.End-1)
    $written=Edit @(@{type='paragraph';text='First fact. Second fact.';style='normal'})
    $answer=$written.wordEdit
    Check ($answer -and $answer.text -ceq "First fact. Second fact.`r") 'Written answer remembers its verified text and exact range'
    Check ($answer.fingerprint -ceq (InvokeHelper 'snapshot').target.fingerprint) 'Written answer fingerprint matches the completed Word document'
    $before=[string]$fixtureDoc.Content.Text
    $bulleted=Edit @(@{type='replace';scope='range';start=$answer.start;end=$answer.end;expectedText=$answer.text;text="First fact.`rSecond fact.";list='bullet'})
    Check ([string]$fixtureDoc.Content.Text -ceq "Keep this question?`rFirst fact.`rSecond fact.`r`r") 'Bullet rewrite replaces the old answer and preserves the question'
    Check ($fixtureDoc.Paragraphs.Item(1).Range.ListFormat.ListType -eq 0) 'Question retains its original non-list formatting'
    Check ($fixtureDoc.Paragraphs.Item(2).Range.ListFormat.ListType -eq 2 -and $fixtureDoc.Paragraphs.Item(3).Range.ListFormat.ListType -eq 2) 'Each answer sentence is a real Word bullet'
    Check ($bulleted.wordEdit.text -ceq "First fact.`rSecond fact.") 'Rewritten answer remains available for later follow-ups'
    [void]$fixtureDoc.Undo(1)
    Check ([string]$fixtureDoc.Content.Text -ceq $before) 'One Undo restores the plain answer after bullet conversion'
    Refuse @(@{type='replace';scope='range';start=$answer.start;end=$answer.end;expectedText=('X'*$answer.text.Length);text='Wrong';list='bullet'}) 'A changed answer cannot be replaced using stale text positions'
    ResetText "Question and answer share a paragraph.`r"
    $testWord.Selection.SetRange(13,20)
    Refuse @(@{type='replace';scope='selection';text='Answer only';list='bullet'}) 'Partial answer selection cannot turn the surrounding question into a bullet'
    Write-Host "$script:checks live Word text-edit checks passed."
}catch{Write-Host $_.ScriptStackTrace;throw}finally{
    $discard=0
    if($fixtureDoc){try{$fixtureDoc.Close([ref]$discard)}catch{Write-Warning $_.Exception.Message}}
    if($testWord -and $ownsInstance -and $testWord.Documents.Count -eq 0){try{$testWord.Quit([ref]$discard)}catch{Write-Warning $_.Exception.Message}}
}
