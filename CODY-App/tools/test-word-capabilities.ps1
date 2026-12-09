$ErrorActionPreference='Stop'
$source=[IO.File]::ReadAllText((Join-Path $PSScriptRoot '../frontend/original-cody/windows/word-document.ps1'))
$connection="try {`$word=[Runtime.InteropServices.Marshal]::GetActiveObject('Word.Application')}"
if(!$source.Contains($connection)){throw 'Review the isolated Word test connection.'}
$helper=[scriptblock]::Create($source.Replace($connection,'try {$word=$testWord}'))
$testWord=$null;$fixtureDoc=$null;$ownsInstance=$false;$script:checks=0
function Check($ok,$name){if(!$ok){throw $name};$script:checks++;Write-Host "PASS $name"}
function InvokeHelper($mode,$plan=$null,$target=$null){$payload=@{mode=$mode;plan=$plan;target=$target};(& $helper)|ConvertFrom-Json}
function Edit($steps){$snapshot=InvokeHelper 'snapshot';InvokeHelper 'execute' @{steps=@($steps)} $snapshot.target}
function ResetText([string]$text){$fixtureDoc.Content.Text=$text.TrimEnd([char]13);$testWord.Selection.SetRange(0,0)}
try{
 $testWord=New-Object -ComObject Word.Application
 if($testWord.Documents.Count -ne 0){throw 'Word test instance is not empty.'}
 $ownsInstance=$true;$testWord.Visible=$false;$testWord.DisplayAlerts=0;$fixtureDoc=$testWord.Documents.Add()
 ResetText "Question stays here`rAnswer text`r"
 Edit @(@{type='format';scope='paragraph';paragraph=2;fontName='Calibri';fontSize=14;color='#FF0000';highlight='yellow';leftIndent=18;spaceAfter=6})|Out-Null
 $range=$fixtureDoc.Paragraphs.Item(2).Range
 Check ($range.Font.Name -eq 'Calibri' -and $range.Font.Size -eq 14 -and $range.Font.Color -eq 255 -and $range.HighlightColorIndex -eq 7) 'Direct font, colour and highlight formatting'
 Check ($fixtureDoc.Paragraphs.Item(1).Range.Font.Color -ne 255) 'Formatting leaves the question unchanged'
 Edit @(@{type='format';scope='paragraph';paragraph=2;style='heading4'})|Out-Null
 Check ($fixtureDoc.Paragraphs.Item(2).Range.Style.NameLocal -eq $fixtureDoc.Styles.Item(-5).NameLocal) 'Apply built-in Heading 4'
 Edit @(@{type='format';scope='paragraph';paragraph=2;style='subtitle'})|Out-Null
 Check ($fixtureDoc.Paragraphs.Item(2).Range.Style.NameLocal -eq $fixtureDoc.Styles.Item(-75).NameLocal) 'Apply built-in Subtitle'
 ResetText "An ONT connects fibre to Ethernet.`rA modem converts cable or telephone signals.`r"
 Edit @(@{type='select';scope='paragraph';paragraph=2},@{type='paragraph';text='Modem';style='heading1'},@{type='select';scope='paragraph';paragraph=1},@{type='paragraph';text='ONT and Modem Comparison';style='title'})|Out-Null
 Check (([string]$fixtureDoc.Content.Text) -ceq "ONT and Modem Comparison`rAn ONT connects fibre to Ethernet.`rModem`rA modem converts cable or telephone signals.`r") 'Insert titles at original paragraph targets while preserving every body paragraph'
 ResetText "Alpha beta Alpha`r"
 Edit @(@{type='find-replace';find='Alpha';replace='Gamma';scope='document';all=$true;matchCase=$true;wholeWord=$true})|Out-Null
 Check ([string]$fixtureDoc.Content.Text -ceq "Gamma beta Gamma`r") 'Literal replace-all edits every intended occurrence'
 $testWord.Selection.SetRange(0,5)
 Edit @(@{type='find-replace';find='Gamma';replace='First';scope='selection';all=$true})|Out-Null
 Check ([string]$fixtureDoc.Content.Text -ceq "First beta Gamma`r") ('Selected find and replace leaves other occurrences alone: '+[string]$fixtureDoc.Content.Text)
 ResetText "`r"
 Edit @(@{type='table';data=@(@('Feature','Benefit'),@('Local','Direct Word edits'));header=$true;scope='cursor'})|Out-Null
 Check ($fixtureDoc.Tables.Count -eq 1 -and $fixtureDoc.Tables.Item(1).Rows.Count -eq 2) 'Create a populated table with a heading row'
 Edit @(@{type='table-format';table=1;fontName='Arial';fontSize=14;shading='#FFFF00'})|Out-Null
 Check ($fixtureDoc.Tables.Item(1).Range.Font.Size -eq 14 -and $fixtureDoc.Tables.Item(1).Range.Font.Name -eq 'Arial' -and $fixtureDoc.Tables.Item(1).Cell(2,1).Shading.BackgroundPatternColor -eq 65535) 'Apply table font, size and shading'
 Check ((InvokeHelper 'snapshot').context.tables[0].data[1][1] -eq 'Direct Word edits') 'Table values are readable in future document context'
 Edit @(@{type='table-cell';table=1;row=2;column=2;text='Updated benefit'})|Out-Null
 Check (([string]$fixtureDoc.Tables.Item(1).Cell(2,2).Range.Text).StartsWith('Updated benefit')) 'Edit one table cell'
 Edit @(@{type='table-row';table=1;row=2;action='after';cells=@('New row','New value')})|Out-Null
 Check ($fixtureDoc.Tables.Item(1).Rows.Count -eq 3 -and ([string]$fixtureDoc.Tables.Item(1).Cell(3,1).Range.Text).StartsWith('New row')) 'Add a populated table row'
 Edit @(@{type='table-column';table=1;column=2;action='after';cells=@('Extra','Second','Third')})|Out-Null
 Check ($fixtureDoc.Tables.Item(1).Columns.Count -eq 3 -and ([string]$fixtureDoc.Tables.Item(1).Cell(2,3).Range.Text).StartsWith('Second')) 'Add a populated table column'
 Edit @(@{type='table-column';table=1;column=3;action='delete'})|Out-Null
 Check ($fixtureDoc.Tables.Item(1).Columns.Count -eq 2) 'Delete only the requested table column'
 Edit @(@{type='table-format';table=1;borders=$false;header=$true;autoFit='window'})|Out-Null
 Check ($fixtureDoc.Tables.Item(1).Rows.Item(1).HeadingFormat -ne 0) 'Format a table without screen control'
 Edit @(@{type='table-row';table=1;row=3;action='delete'})|Out-Null
 Check ($fixtureDoc.Tables.Item(1).Rows.Count -eq 2) 'Delete only the requested table row'
 Edit @(@{type='table-delete';table=1})|Out-Null
 Check ($fixtureDoc.Tables.Count -eq 0) 'Remove the requested table'
 ResetText "Question?`rOld answer`r"
 $answer=$fixtureDoc.Paragraphs.Item(2).Range
 Edit @(@{type='table';data=@(@('Item','Meaning'),@('New','Answer'));header=$true;scope='range';start=$answer.Start;end=$answer.End;expectedText=[string]$answer.Text;replaceSource=$true})|Out-Null
 Check ($fixtureDoc.Tables.Count -eq 1 -and ([string]$fixtureDoc.Content.Text).StartsWith("Question?`r") -and !([string]$fixtureDoc.Content.Text).Contains('Old answer')) 'Convert just the answer to a table and preserve the question'
 ResetText "A heading`rBody paragraph`r"
 Edit @(@{type='header';text='Report header';align='center'},@{type='footer';text='Report footer'})|Out-Null
 Check (([string]$fixtureDoc.Sections.Item(1).Headers.Item(1).Range.Text).Contains('Report header') -and ([string]$fixtureDoc.Sections.Item(1).Footers.Item(1).Range.Text).Contains('Report footer')) 'Write headers and footers directly'
 Edit @(@{type='page-numbers';location='footer';align='right'})|Out-Null
 Check ($fixtureDoc.Sections.Item(1).Footers.Item(1).PageNumbers.Count -gt 0) 'Insert real automatic page numbers'
 Edit @(@{type='page-layout';paper='a4';orientation='landscape';leftMargin=36;rightMargin=36;columns=2})|Out-Null
 Check ($fixtureDoc.PageSetup.Orientation -eq 1 -and [Math]::Abs($fixtureDoc.PageSetup.LeftMargin-36) -lt 1 -and $fixtureDoc.PageSetup.TextColumns.Count -eq 2) 'Set paper layout, margins, orientation and columns'
 Edit @(@{type='comment';scope='paragraph';paragraph=2;text='Review this explanation'})|Out-Null
 Check ($fixtureDoc.Comments.Count -eq 1) 'Add an anchored review comment'
 $testWord.Selection.SetRange(5,5)
 Edit @(@{type='footnote';scope='cursor';text='Footnote source'})|Out-Null
 Check ($fixtureDoc.Footnotes.Count -eq 1) 'Insert a real footnote'
 $testWord.Selection.SetRange(5,5)
 Edit @(@{type='endnote';scope='cursor';text='Endnote source'})|Out-Null
 Check ($fixtureDoc.Endnotes.Count -eq 1) 'Insert a real endnote'
 $before=[string]$fixtureDoc.Content.Text;$testWord.Selection.SetRange(0,$fixtureDoc.Content.End-1);$refused=$false
 try{Edit @(@{type='replace';scope='selection';text='Unrequested replacement'})|Out-Null}catch{$refused=$true}
 Check ($refused -and [string]$fixtureDoc.Content.Text -ceq $before -and $fixtureDoc.Footnotes.Count -eq 1 -and $fixtureDoc.Endnotes.Count -eq 1) 'Rewriting text cannot silently remove existing note references'
 $testWord.Selection.SetRange(0,0)
 Edit @(@{type='track-changes';enabled=$true})|Out-Null
 Check ($fixtureDoc.TrackRevisions) 'Enable Track Changes'
 Edit @(@{type='track-changes';enabled=$false})|Out-Null
 Check (!$fixtureDoc.TrackRevisions) 'Disable Track Changes'
 ResetText "Link here`r"
 Edit @(@{type='hyperlink';text='Example';address='https://example.com'})|Out-Null
 Check ($fixtureDoc.Hyperlinks.Count -eq 1 -and ([uri]$fixtureDoc.Hyperlinks.Item(1).Address).AbsoluteUri -eq 'https://example.com/') 'Insert a verified hyperlink'
 ResetText "A heading`rBody`r"
 $fixtureDoc.Paragraphs.Item(1).Range.Style=$fixtureDoc.Styles.Item(-2)
 $testWord.Selection.SetRange($fixtureDoc.Content.End-1,$fixtureDoc.Content.End-1)
 Edit @(@{type='table-of-contents';from=1;to=3},@{type='update-fields'})|Out-Null
 Check ($fixtureDoc.TablesOfContents.Count -eq 1) 'Create and update a heading-based table of contents'
 ResetText "Original`r"
 $edited=Edit @(@{type='format';scope='paragraph';fontSize=18})
 Edit @(@{type='undo';expectedFingerprint=$edited.wordContext.fingerprint;undoFingerprint=$edited.wordContext.undoFingerprint})|Out-Null
 Check ($fixtureDoc.Paragraphs.Item(1).Range.Font.Size -ne 18) 'Natural Undo restores the last verified local edit'
 $created=InvokeHelper 'execute' @{steps=@(@{type='new-document'})}
 Check ($testWord.Documents.Count -eq 2 -and $created.wordContext.window) 'Create a new blank document without replacing the existing document'
 $discard=0;$testWord.ActiveDocument.Close([ref]$discard);$fixtureDoc.Activate()
 $original=[string]$fixtureDoc.Content.Text
 $created=InvokeHelper 'execute' @{steps=@(@{type='new-document'},@{type='paragraph';text='A new report';style='heading1'},@{type='paragraph';text='Report body';style='normal'})}
 Check ($created.completed -eq 3 -and ([string]$testWord.ActiveDocument.Content.Text).Contains('Report body') -and [string]$fixtureDoc.Content.Text -ceq $original) 'Create and populate a new document while preserving the original'
 Check ($created.wordEdit.fingerprint -ceq (InvokeHelper 'snapshot').target.fingerprint) 'New report retains a stable answer target for conversational follow-ups'
 $testWord.ActiveDocument.Close([ref]$discard);$fixtureDoc.Activate()
 $failed=$false
 try{InvokeHelper 'execute' @{steps=@(@{type='new-document'},@{type='paragraph';text='Temporary report';style='normal'},@{type='table-cell';table=99;row=1;column=1;text='bad'})}|Out-Null}catch{$failed=$true}
 Check ($failed -and $testWord.Documents.Count -eq 1 -and [string]$fixtureDoc.Content.Text -ceq $original) 'Discard a failed new-document batch without changing the original'
 Write-Host "$script:checks live extended Word checks passed."
}catch{Write-Host $_.ScriptStackTrace;throw}finally{
 $discard=0
 if($testWord -and $ownsInstance){foreach($document in @($testWord.Documents)){try{$document.Close([ref]$discard)}catch{Write-Warning $_.Exception.Message}};if($testWord.Documents.Count -eq 0){$testWord.Quit([ref]$discard)}}
}
