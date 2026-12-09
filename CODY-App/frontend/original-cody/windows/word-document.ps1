$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.Encoding]::UTF8
if($payload.mode -eq 'reference-layout'){
    # Read only the document structure. Never open the reference in Word.
    Add-Type -AssemblyName System.IO.Compression
    $file=[string]$payload.path
    if([IO.Path]::GetExtension($file) -ne '.docx'){throw 'Choose a .docx formatting reference.'}
    $source=[IO.File]::Open($file,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::ReadWrite)
    $archive=$null
    try{
        $archive=[IO.Compression.ZipArchive]::new($source,[IO.Compression.ZipArchiveMode]::Read,$true)
        $part=$archive.GetEntry('word/document.xml')
        if(!$part -or $part.Length -gt 2000000){throw 'The Word formatting reference could not be read.'}
        $settings=[Xml.XmlReaderSettings]::new()
        $settings.DtdProcessing=[Xml.DtdProcessing]::Prohibit
        $settings.MaxCharactersInDocument=2000000
        $stream=$part.Open()
        try{
            $reader=[Xml.XmlReader]::Create($stream,$settings)
            try{$xml=[Xml.XmlDocument]::new();$xml.Load($reader)}
            finally{$reader.Dispose()}
        }finally{$stream.Dispose()}
    }finally{
        if($archive){$archive.Dispose()}
        $source.Dispose()
    }
    $namespaces=[Xml.XmlNamespaceManager]::new($xml.NameTable)
    $wordNamespace='http://schemas.openxmlformats.org/wordprocessingml/2006/main'
    $namespaces.AddNamespace('w',$wordNamespace)
    $namespaces.AddNamespace('wp','http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing')
    function ReferenceValue($node,$query,$attribute='val'){
        $item=$node.SelectSingleNode($query,$namespaces)
        if($item){$item.GetAttribute($attribute,$wordNamespace)}
    }
    $number=0
    $paragraphs=@(foreach($paragraph in ($xml.SelectNodes('/w:document/w:body/w:p',$namespaces) | Select-Object -First 60)){
        $number++
        $layout=@{paragraph=$number}
        foreach($field in @(
            @{name='style';query='w:pPr/w:pStyle';attribute='val'},
            @{name='align';query='w:pPr/w:jc';attribute='val'},
            @{name='beforeTwips';query='w:pPr/w:spacing';attribute='before'},
            @{name='afterTwips';query='w:pPr/w:spacing';attribute='after'},
            @{name='lineSpacing';query='w:pPr/w:spacing';attribute='line'}
        )){
            $value=ReferenceValue $paragraph $field.query $field.attribute
            if($value){$layout[$field.name]=$value.Substring(0,[Math]::Min($value.Length,48))}
        }
        if($paragraph.SelectSingleNode('w:pPr/w:pageBreakBefore[not(@w:val="0" or @w:val="false" or @w:val="off")] | .//w:br[@w:type="page"]',$namespaces)){$layout.pageBreak=$true}
        if($paragraph.SelectSingleNode('w:pPr/w:numPr',$namespaces)){$layout.list=$true}
        if($paragraph.SelectSingleNode('w:r/w:rPr/w:b[not(@w:val="0" or @w:val="false" or @w:val="off")]',$namespaces)){$layout.boldRuns=$true}
        $picture=$paragraph.SelectSingleNode('.//wp:anchor | .//wp:inline',$namespaces)
        if($picture){
            $position=$picture.SelectSingleNode('wp:positionH/wp:align',$namespaces)
            $wrap=$picture.SelectSingleNode('wp:wrapSquare | wp:wrapTight | wp:wrapTopAndBottom | wp:wrapThrough | wp:wrapNone',$namespaces)
            $width=$picture.SelectSingleNode('wp:extent',$namespaces)
            $layout.picture=@{kind=$picture.LocalName;wrap=$wrap.LocalName}
            if($position -and $position.InnerText -in 'left','right','center','inside','outside'){$layout.picture.align=$position.InnerText}
            [long]$extent=0
            if($width -and [long]::TryParse($width.GetAttribute('cx'),[ref]$extent) -and $extent -gt 0){$layout.picture.widthPoints=[Math]::Round($extent/12700)}
        }
        if($layout.Count -gt 1){$layout}
    })
    @{ok=$true;paragraphs=$paragraphs}|ConvertTo-Json -Depth 6 -Compress
    return
}
try {$word=[Runtime.InteropServices.Marshal]::GetActiveObject('Word.Application')}
catch {
    if($payload.mode -eq 'execute' -and @($payload.plan.steps).Count -gt 0 -and $payload.plan.steps[0].type -eq 'new-document'){
        $word=New-Object -ComObject Word.Application;$word.Visible=$true
    }else{throw 'Open Microsoft Word and choose a document first.'}
}

function Fingerprint($document) {
    # Word exports fresh editing-session IDs even when content is unchanged.
    # Exclude those IDs while retaining text, styles, pictures and layout.
    $value=[regex]::Replace([string]$document.Content.WordOpenXML,'\s+w:rsid\w*="[^"]*"','')
    $value=[regex]::Replace($value,'<w:rsids>[\s\S]*?</w:rsids>','')
    # Word regenerates these IDs when it exports a floating drawing range.
    # Keep the image data, anchor geometry, and wrap properties in the hash.
    $value=[regex]::Replace($value,'\s+wp14:(?:anchorId|editId)="[^"]*"','')
    # Unsaved documents with comments regenerate paragraph/document IDs on each
    # export. Canonicalise IDs while retaining their comment-thread references.
    $value=[regex]::Replace($value,'\s+w14:textId="[^"]*"','')
    $value=[regex]::Replace($value,'<w14:docId\b[^>]*/>','')
    $paragraphIds=@{}
    $value=[regex]::Replace($value,'((?:w14|w15|w16cid|w16cex):paraId(?:Parent)?=)"([^"]*)"',{
        param($match)
        $id=$match.Groups[2].Value
        if(!$paragraphIds.ContainsKey($id)){$paragraphIds[$id]=$paragraphIds.Count}
        return $match.Groups[1].Value+'"P'+$paragraphIds[$id]+'"'
    })
    $hash=[Security.Cryptography.SHA256]::Create()
    try {return [Convert]::ToBase64String($hash.ComputeHash([Text.Encoding]::UTF8.GetBytes($value)))}
    finally {$hash.Dispose()}
}

function CheckedDocument {
    if(!$word.ActiveDocument -or !$word.ActiveWindow){throw 'Choose an open Word document.'}
    $document=$word.ActiveDocument
    if($payload.target){
        $target=$payload.target
        if($document.FullName -cne $target.fullName -or [string]$word.ActiveWindow.Hwnd -ne $target.window){
            throw 'The active Word document changed. Select the intended document and send the request again.'
        }
        if((Fingerprint $document) -cne $target.fingerprint){
            throw 'The document was edited while this request was being prepared. Send the request again.'
        }
        $current=$word.Selection.Range
        if($current.StoryType -ne 1 -or $current.Start -ne $target.start -or $current.End -ne $target.end){
            throw 'The Word selection changed. Place the cursor or select the text and try again.'
        }
    }
    return $document
}

function InitialiseDocumentMetadata($document){
    foreach($collection in @('Shapes','InlineShapes','Tables','Comments','Footnotes','Endnotes')){[void]$document.$collection.Count}
    [void]$document.TrackRevisions;[void]$document.PageSetup.TextColumns.Count
    foreach($section in $document.Sections){[void]$section.Headers.Item(1).Range.Text;[void]$section.Footers.Item(1).Range.Text}
    if($document.PSObject.Methods['ComputeStatistics']){[void]$document.ComputeStatistics(2)}
}

if($payload.mode -eq 'snapshot'){
    $doc=CheckedDocument
    InitialiseDocumentMetadata $doc
    $selection=$word.Selection.Range
    if($selection.StoryType -ne 1){throw 'Place the cursor in the main document text first.'}
    $paragraphs=@()
    $currentParagraph=$null
    $remaining=24000
    for($number=1;$number -le [Math]::Min($doc.Paragraphs.Count,120) -and $remaining -gt 0;$number++){
        $paragraph=$doc.Paragraphs.Item($number)
        $text=[string]$paragraph.Range.Text
        $fullLength=$text.Length
        if($paragraph.Range.Start -le $selection.Start -and $paragraph.Range.End -gt $selection.Start){$currentParagraph=$number}
        $text=$text.Substring(0,[Math]::Min($text.Length,$remaining))
        $remaining-=$text.Length
        $paragraphs+=@{number=$number;text=$text;style=[string]$paragraph.Range.Style.NameLocal;truncated=($text.Length -lt $fullLength)}
    }
    # Reading Shapes initializes Word's default shape settings in a new document.
    # Do it before fingerprinting so this snapshot cannot invalidate its own guard.
    $pictureCount=$doc.Shapes.Count
    $inlinePictureCount=$doc.InlineShapes.Count
    $tables=@();$tableRemaining=8000
    for($t=1;$t -le [Math]::Min($doc.Tables.Count,10) -and $tableRemaining -gt 0;$t++){
        $table=$doc.Tables.Item($t);$rows=@();$readable=$true;$rowCount=0
        try{
            $rowCount=$table.Rows.Count
            for($r=1;$r -le [Math]::Min($table.Rows.Count,20);$r++){
                $cells=@()
                for($c=1;$c -le [Math]::Min($table.Columns.Count,12);$c++){
                    $cellText=([string]$table.Cell($r,$c).Range.Text).TrimEnd([char]13,[char]7)
                    $excerpt=$cellText.Substring(0,[Math]::Min($cellText.Length,[Math]::Min(200,$tableRemaining)))
                    $tableRemaining-=$excerpt.Length;$cells+=,$excerpt
                }
                $rows+=,@($cells)
            }
        }catch{$readable=$false}
        $tables+=@{index=$t;data=$rows;readable=$readable;truncated=($tableRemaining -eq 0 -or $rowCount -gt 20 -or !$readable)}
    }
    # COM can initialise document settings when these collections are first read.
    # Finish all context reads before taking the mutation guard fingerprint.
    $tableCount=$doc.Tables.Count;$commentCount=$doc.Comments.Count
    $footnoteCount=$doc.Footnotes.Count;$endnoteCount=$doc.Endnotes.Count;$trackChanges=[bool]$doc.TrackRevisions
    $layout=$doc.PageSetup
    $pageLayout=@{orientation=$layout.Orientation;topMargin=$layout.TopMargin;bottomMargin=$layout.BottomMargin;leftMargin=$layout.LeftMargin;rightMargin=$layout.RightMargin;columns=$layout.TextColumns.Count}
    $runningText=@()
    for($s=1;$s -le [Math]::Min($doc.Sections.Count,5);$s++){
        $section=$doc.Sections.Item($s)
        $header=[string]$section.Headers.Item(1).Range.Text;$footer=[string]$section.Footers.Item(1).Range.Text
        $runningText+=@{section=$s;header=$header.Substring(0,[Math]::Min($header.Length,500));footer=$footer.Substring(0,[Math]::Min($footer.Length,500))}
    }
    @{
        ok=$true
        target=@{document=$doc.Name;fullName=$doc.FullName;window=[string]$word.ActiveWindow.Hwnd;
            fingerprint=(Fingerprint $doc);start=[int]$selection.Start;end=[int]$selection.End;saved=[bool]$doc.Saved}
        context=@{document=$doc.Name;paragraphs=$paragraphs;paragraphCount=$doc.Paragraphs.Count;currentParagraph=$currentParagraph;truncated=($remaining -le 0 -or $doc.Paragraphs.Count -gt 120);
            selectedText=([string]$selection.Text).Substring(0,[Math]::Min(([string]$selection.Text).Length,8000));
            selectionTruncated=(([string]$selection.Text).Length -gt 8000);
            pictureCount=$pictureCount;inlinePictureCount=$inlinePictureCount;readOnly=[bool]$doc.ReadOnly;
            tables=$tables;tableCount=$tableCount;commentCount=$commentCount;footnoteCount=$footnoteCount;endnoteCount=$endnoteCount;trackChanges=$trackChanges;pageLayout=$pageLayout;runningText=$runningText}
    }|ConvertTo-Json -Depth 8 -Compress
    return
}
if($payload.mode -ne 'execute'){throw 'Unsupported Word document operation.'}
$steps=@($payload.plan.steps)
if(!$steps.Count){throw 'Choose a Word document edit.'}
if($steps.Count -eq 1 -and $steps[0].type -eq 'new-document'){
    $doc=$word.Documents.Add();$doc.Activate()
    InitialiseDocumentMetadata $doc
    @{ok=$true;completed=1;document=$doc.Name;execution='Word COM';message='New document created.';
      wordContext=@{document=$doc.Name;fullName=$doc.FullName;window=[string]$word.ActiveWindow.Hwnd;fingerprint=(Fingerprint $doc)}}|ConvertTo-Json -Depth 4 -Compress
    return
}
if($steps.Count -eq 1 -and $steps[0].type -eq 'open'){
    $file=[IO.Path]::GetFullPath($steps[0].path)
    if(!(Test-Path -LiteralPath $file -PathType Leaf)){throw 'The Word document could not be found.'}
    $doc=$null
    foreach($candidate in $word.Documents){
        if($candidate.FullName -eq $file){$doc=$candidate;break}
    }
    if(!$doc){
        $security=$word.AutomationSecurity
        try {$word.AutomationSecurity=3;$doc=$word.Documents.Open($file,$false,$false)}
        finally {$word.AutomationSecurity=$security}
    }
    $doc.Activate()
    @{ok=$true;completed=1;document=$doc.Name;message='Document opened in Word.';execution='Word COM';
      wordContext=@{document=$doc.Name;fullName=$doc.FullName;window=[string]$word.ActiveWindow.Hwnd;fingerprint=(Fingerprint $doc)}}|ConvertTo-Json -Depth 4 -Compress
    return
}
$createdDocument=$false;$previousDocument=$null
if($steps.Count -gt 1 -and $steps[0].type -eq 'new-document'){
    $previousDocument=$word.ActiveDocument
    $doc=$word.Documents.Add();$doc.Activate();$createdDocument=$true
    InitialiseDocumentMetadata $doc
    $payload.target=@{document=$doc.Name;fullName=$doc.FullName;window=[string]$word.ActiveWindow.Hwnd;
        fingerprint=(Fingerprint $doc);start=[int]$word.Selection.Start;end=[int]$word.Selection.End;saved=$false}
    $steps=@($steps | Select-Object -Skip 1)
}
$doc=CheckedDocument
if($doc.ReadOnly -or $doc.ProtectionType -ne -1){throw 'Choose an editable, unprotected Word document.'}
if($steps.Count -eq 1 -and $steps[0].type -eq 'undo'){
    $step=$steps[0]
    if((Fingerprint $doc) -cne $step.expectedFingerprint -or !$step.undoFingerprint){throw 'The document changed since the last C.O.D.Y. edit. Use Undo in Word to choose what to undo.'}
    $undone=$doc.Undo(1)
    if(!$undone){throw 'Word could not undo the previous edit. No change was made.'}
    if((Fingerprint $doc) -cne $step.undoFingerprint){
        if($doc.Redo(1) -and (Fingerprint $doc) -ceq $step.expectedFingerprint){throw 'Word could not verify that Undo belonged to my last edit, so it was restored.'}
        throw 'Word could not verify the previous edit was undone or restored. Check the document before continuing.'
    }
    @{ok=$true;completed=1;document=$doc.Name;execution='Word COM';message='Last C.O.D.Y. edit undone.';
      wordContext=@{document=$doc.Name;fullName=$doc.FullName;window=[string]$word.ActiveWindow.Hwnd;fingerprint=(Fingerprint $doc)}}|ConvertTo-Json -Depth 4 -Compress
    return
}

function TargetRange($step) {
    if($step.scope -eq 'range'){
        if($null -eq $step.start -or $null -eq $step.end -or $step.start -lt 0 -or $step.end -le $step.start -or $step.end -gt $doc.Content.End){throw 'Choose a verified Word text range.'}
        $exact=$doc.Range([int]$step.start,[int]$step.end)
        if([string]$exact.Text -cne [string]$step.expectedText){throw 'The intended Word text changed. Select it and try again.'}
        return $exact
    }
    if($step.paragraph){
        if($step.paragraph -lt 1 -or $step.paragraph -gt $doc.Paragraphs.Count){throw 'That paragraph is no longer available.'}
        if($null -ne $step.through){
            if($step.through -lt $step.paragraph -or $step.through -gt $doc.Paragraphs.Count){throw 'That paragraph range is no longer available.'}
            return $doc.Range($doc.Paragraphs.Item([int]$step.paragraph).Range.Start,$doc.Paragraphs.Item([int]$step.through).Range.End)
        }
        return $doc.Paragraphs.Item([int]$step.paragraph).Range
    }
    switch($step.scope){
        'document' {return $doc.Content}
        'append' {return $doc.Range($doc.Content.End-1,$doc.Content.End-1)}
        'paragraph' {return $script:selection.Paragraphs.Item(1).Range}
        'selection' {return $script:selection.Duplicate}
        default {return $script:cursor.Duplicate}
    }
}

function TextEditRange($step) {
    if($step.scope -and $step.scope -notin 'selection','paragraph','range'){throw 'Choose selected text or a paragraph to edit.'}
    if($step.type -eq 'delete' -and !$step.scope -and !$step.paragraph){throw 'Choose the text to delete.'}
    if($step.scope -eq 'range'){
        if($step.type -notin 'replace','delete' -or $null -eq $step.start -or $null -eq $step.end -or
           $step.start -lt 0 -or $step.end -le $step.start -or $step.end -gt $doc.Content.End -or
           ([string]$step.expectedText).Length -ne ($step.end-$step.start)) {throw 'Choose a verified answer range to rewrite.'}
        $range=$doc.Range([int]$step.start,[int]$step.end)
        if([string]$range.Text -cne [string]$step.expectedText){throw 'The previous answer changed. Select the answer text and try again.'}
    }else{
        $range=if($step.paragraph -or $step.scope -eq 'paragraph'){(TargetRange $step).Duplicate}else{$script:selection.Duplicate}
    }
    if($range.StoryType -ne 1 -or $range.Start -eq $range.End){throw 'Select the text to edit in the main Word document first.'}
    if($range.InlineShapes.Count -gt 0 -or ([string]$range.Text).Contains([char]1)){
        throw 'This text contains an embedded picture. Select text beside the picture to edit it.'
    }
    if($range.Fields.Count -gt 0 -or ([string]$range.Text).Contains([char]7)){
        throw 'Select plain text outside fields and table boundaries to edit it.'
    }
    if($range.Footnotes.Count -gt 0 -or $range.Endnotes.Count -gt 0){
        throw 'Select text beside the note references so the existing footnotes and endnotes remain unchanged.'
    }
    if($step.type -eq 'delete'){
        foreach($shape in $doc.Shapes){
            if($shape.Anchor.Start -ge $range.Start -and $shape.Anchor.Start -lt $range.End){throw 'This text anchors a picture or object. Select text beside its anchor to delete it.'}
        }
    }
    # Keep Word's mandatory final paragraph mark. Rewrites also keep the final
    # marker of a numbered/current paragraph so the next paragraph stays intact.
    if($range.End -eq $doc.Content.End -or ($step.type -eq 'replace' -and ($step.paragraph -or $step.scope -eq 'paragraph' -or $step.list -eq 'bullet'))){
        if(([string]$range.Text).EndsWith("`r")){$range.MoveEnd(1,-1)|Out-Null}
    }
    if($step.list -eq 'bullet' -and ($range.Start -ne $range.Paragraphs.Item(1).Range.Start -or
       $range.End -ne $range.Paragraphs.Item($range.Paragraphs.Count).Range.End-1)){
        throw 'Select complete answer paragraphs so the question and neighbouring text keep their formatting.'
    }
    if($range.Start -eq $range.End -and $step.type -eq 'delete'){throw 'The chosen paragraph is already empty.'}
    return $range
}

function ApplyFormat($range,$step) {
    if($step.style){
        $styleId=@{normal=-1;title=-63;subtitle=-75;heading1=-2;heading2=-3;heading3=-4;heading4=-5;heading5=-6;heading6=-7;heading7=-8;heading8=-9;heading9=-10;label=-1}[[string]$step.style]
        $range.Style=$doc.Styles.Item($styleId)
        $range.Font.Reset()
        if($step.style -eq 'label'){$range.Font.Bold=-1}
    }
    foreach($property in @('bold','italic','underline','superscript','subscript')){
        if($null -ne $step.$property){
            $value=if($step.$property){-1}else{0}
            if($property -eq 'underline'){$value=if($step.$property){1}else{0}}
            $range.Font.$property=$value
        }
    }
    if($null -ne $step.strike){$range.Font.StrikeThrough=if($step.strike){-1}else{0}}
    if($step.fontName){$range.Font.Name=[string]$step.fontName}
    if($step.color){
        $hex=([string]$step.color).TrimStart('#')
        $range.Font.Color=[Convert]::ToInt32($hex.Substring(0,2),16)+256*[Convert]::ToInt32($hex.Substring(2,2),16)+65536*[Convert]::ToInt32($hex.Substring(4,2),16)
    }
    if($step.highlight){$range.HighlightColorIndex=@{none=0;yellow=7;green=4;cyan=3;pink=5;blue=2;red=6;grey=16}[[string]$step.highlight]}
    foreach($property in @('leftIndent','rightIndent','firstLineIndent','keepWithNext','pageBreakBefore')){
        if($null -ne $step.$property){$range.ParagraphFormat.$property=$step.$property}
    }
    if($null -ne $step.fontSize){$range.Font.Size=[single]$step.fontSize}
    if($step.align){$range.ParagraphFormat.Alignment=@{left=0;center=1;right=2;justify=3}[[string]$step.align]}
    if($null -ne $step.spaceBefore){$range.ParagraphFormat.SpaceBefore=[single]$step.spaceBefore}
    if($null -ne $step.spaceAfter){$range.ParagraphFormat.SpaceAfter=[single]$step.spaceAfter}
    if($null -ne $step.lineSpacing){
        $range.ParagraphFormat.LineSpacingRule=5
        $range.ParagraphFormat.LineSpacing=[single](12*$step.lineSpacing)
    }
    switch($step.list){
        'bullet' {$range.ListFormat.ApplyBulletDefault()|Out-Null}
        'number' {$range.ListFormat.ApplyNumberDefault()|Out-Null}
        'none' {$range.ListFormat.RemoveNumbers()|Out-Null}
    }
}

function Picture($step) {
    if($step.paragraph){$anchor=TargetRange $step}else{$anchor=$script:cursor.Duplicate}
    $anchor.Collapse(1)
    if($step.type -eq 'picture'){
        if(!(Test-Path -LiteralPath $step.path -PathType Leaf)){throw 'The chosen picture is unavailable.'}
        $picture=$doc.InlineShapes.AddPicture([string]$step.path,$false,$true,$anchor)
        $isInline=$true
    }elseif($step.index){
        if($step.index -gt $doc.Shapes.Count){throw 'The selected floating picture is unavailable.'}
        $picture=$doc.Shapes.Item([int]$step.index)
        $isInline=$false
    }elseif($script:selection.InlineShapes.Count -eq 1){
        $picture=$script:selection.InlineShapes.Item(1)
        $isInline=$true
    }elseif($doc.Shapes.Count -eq 1 -and $doc.InlineShapes.Count -eq 0){
        $picture=$doc.Shapes.Item(1)
        $isInline=$false
    }elseif($doc.InlineShapes.Count -eq 1 -and $doc.Shapes.Count -eq 0){
        $picture=$doc.InlineShapes.Item(1)
        $isInline=$true
    }else{throw 'Select the picture to position, or specify its picture number.'}
    if($step.wrap -eq 'inline'){
        if(!$isInline){$picture=$picture.ConvertToInlineShape()}
    }else{
        if($isInline){$picture=$picture.ConvertToShape()}
        $picture.WrapFormat.Type=@{square=0;tight=1;'top-bottom'=4}[[string]$step.wrap]
        $picture.RelativeHorizontalPosition=0 # wdRelativeHorizontalPositionMargin
        $picture.RelativeVerticalPosition=2 # wdRelativeVerticalPositionParagraph
        $picture.Left=@{left=-999998;center=-999995;right=-999996}[[string]$step.align]
        $picture.Top=if($null -ne $step.top){[single]$step.top}else{0}
        $picture.WrapFormat.DistanceLeft=10
        $picture.WrapFormat.DistanceRight=10
        $picture.LockAnchor=-1
        $picture.LayoutInCell=-1
    }
    $picture.LockAspectRatio=-1
    $available=$doc.PageSetup.PageWidth-$doc.PageSetup.LeftMargin-$doc.PageSetup.RightMargin
    $picture.Width=[single][Math]::Min($(if($null -ne $step.width){$step.width}else{180}),$available)
    foreach($edge in @('Left','Right','Top','Bottom')){
        $key='crop'+$edge
        if($null -ne $step.$key){$picture.PictureFormat.('Crop'+$edge)=[single]$step.$key}
    }
    if($picture.Width -le 0){throw 'Word could not verify the picture dimensions.'}
    if($step.type -eq 'picture' -and $isInline){
        $script:cursor=$picture.Range.Duplicate
        $script:cursor.Collapse(0)
    }
    if($step.wrap -ne 'inline' -and $picture.WrapFormat.Type -ne @{square=0;tight=1;'top-bottom'=4}[[string]$step.wrap]){
        throw 'Word could not verify picture wrapping.'
    }
}

function ReviseText($range,$text) {
    $anchored=@($doc.Shapes | Where-Object {$_.Anchor.Start -ge $range.Start -and $_.Anchor.Start -lt $range.End})
    if($anchored.Count -gt 1){throw 'This text anchors several pictures. Select text after their anchors to revise it.'}
    $picture=$null
    if($anchored.Count -eq 1){
        $shape=$anchored[0]
        if($shape.Type -notin @(11,13)){throw 'This text anchors an object that must be edited separately.'}
        $picture=@{name=$shape.Name;width=$shape.Width;height=$shape.Height;aspect=$shape.LockAspectRatio;
            left=$shape.Left;top=$shape.Top;horizontal=$shape.RelativeHorizontalPosition;vertical=$shape.RelativeVerticalPosition;
            wrap=$shape.WrapFormat.Type;distanceLeft=$shape.WrapFormat.DistanceLeft;distanceRight=$shape.WrapFormat.DistanceRight;
            distanceTop=$shape.WrapFormat.DistanceTop;distanceBottom=$shape.WrapFormat.DistanceBottom;
            lock=$shape.LockAnchor;layout=$shape.LayoutInCell}
        $start=$range.Start
        $inline=$shape.ConvertToInlineShape()
        if($inline.Range.Start -ne $start){throw 'Select text after the picture anchor to revise this section.'}
        # Keep the picture character outside the text replacement. Converting it
        # back restores the original floating layout without using the clipboard.
        $range.Start=$inline.Range.End
    }
    $range.Text=$text
    if($range.Text -cne $text){throw 'Word could not verify the revised text.'}
    if($picture){
        $shape=$inline.ConvertToShape()
        $shape.LockAspectRatio=0
        $shape.Width=$picture.width;$shape.Height=$picture.height
        $shape.LockAspectRatio=$picture.aspect
        $shape.RelativeHorizontalPosition=$picture.horizontal;$shape.RelativeVerticalPosition=$picture.vertical
        $shape.Left=$picture.left;$shape.Top=$picture.top
        $shape.WrapFormat.Type=$picture.wrap
        $shape.WrapFormat.DistanceLeft=$picture.distanceLeft;$shape.WrapFormat.DistanceRight=$picture.distanceRight
        $shape.WrapFormat.DistanceTop=$picture.distanceTop;$shape.WrapFormat.DistanceBottom=$picture.distanceBottom
        $shape.LockAnchor=$picture.lock;$shape.LayoutInCell=$picture.layout
        $shape.Name=$picture.name
    }
}

# One Word undo record covers the local editing batch. File writes are performed
# only after the editable operations have succeeded.
function CheckEditCancelled {
    if($payload.cancelPath -and [IO.File]::Exists($payload.cancelPath)){
        throw [OperationCanceledException]::new('Word editing was cancelled.')
    }
}

function CheckedTable($number){
    if($number -lt 1 -or $number -gt $doc.Tables.Count){throw 'Choose an existing table number.'}
    return $doc.Tables.Item([int]$number)
}
function PlainCell($table,$row,$column){
    try{$cell=$table.Cell([int]$row,[int]$column)}catch{throw 'Choose an existing cell in an unmerged table.'}
    if($cell.Range.Fields.Count -or $cell.Range.InlineShapes.Count){throw 'Edit a plain text cell without fields or pictures.'}
    return $cell
}
function ReplaceMatches($step){
    $search=if($step.scope -eq 'document'){$doc.Content.Duplicate}else{$script:selection.Duplicate}
    if($search.Start -eq $search.End){throw 'Select the text to search, or ask to replace throughout the document.'}
    $offset=$search.Start;$ranges=@()
    $pattern=[regex]::Escape([string]$step.find)
    if($step.wholeWord){$pattern='(?<![\p{L}\p{N}_])'+$pattern+'(?![\p{L}\p{N}_])'}
    $options=[Text.RegularExpressions.RegexOptions]::CultureInvariant
    if(!$step.matchCase){$options=$options -bor [Text.RegularExpressions.RegexOptions]::IgnoreCase}
    $found=[regex]::Matches([string]$search.Text,$pattern,$options)
    if($step.all -and $found.Count -gt 1000){throw 'Replace at most 1,000 matches in one request.'}
    foreach($match in $found){
        CheckEditCancelled
        $range=$doc.Range($offset+$match.Index,$offset+$match.Index+$match.Length)
        if($range.Fields.Count -or $range.InlineShapes.Count -or ([string]$range.Text).IndexOfAny(@([char]1,[char]7,[char]13)) -ge 0){throw 'Find and replace supports plain text within paragraphs.'}
        $ranges+=,$range
        if(!$step.all){break}
    }
    if(!$ranges.Count){throw 'That text was not found in the chosen Word text.'}
    for($i=$ranges.Count-1;$i -ge 0;$i--){
        CheckEditCancelled
        $ranges[$i].Text=[string]$step.replace
        if([string]$ranges[$i].Text -cne [string]$step.replace){throw 'Word could not verify a text replacement.'}
    }
}

function WriteTypedText($cursor,[string]$text) {
    $caret=$cursor.Duplicate
    $caret.Collapse(1)
    $start=$caret.Start
    $expectedEnd=$doc.Content.End
    $caret.Select()
    $characters=[Globalization.StringInfo]::GetTextElementEnumerator($text)
    $frame=[Text.StringBuilder]::new()
    while($characters.MoveNext()){
        [void]$frame.Append($characters.GetTextElement())
        for($i=1;$i -lt $charactersPerFrame -and $characters.MoveNext();$i++){
            [void]$frame.Append($characters.GetTextElement())
        }
        CheckEditCancelled
        $active=$word.Selection.Range
        if([string]$word.ActiveWindow.Hwnd -ne $payload.target.window -or $word.ActiveDocument.FullName -cne $doc.FullName -or
           $active.StoryType -ne 1 -or $active.Start -ne $caret.Start -or $active.End -ne $caret.Start -or
           $doc.Content.End -ne $expectedEnd){
            $script:typingInterrupted=$true
            throw 'The Word document or cursor changed. Typing stopped. Text already typed was kept.'
        }
        $value=$frame.ToString()
        $caret.Text=$value
        if($caret.Text -cne $value){throw 'Word could not verify the typed text.'}
        $caret.Collapse(0)
        $caret.Select()
        $expectedEnd=$doc.Content.End
        [void]$frame.Clear()
        Start-Sleep -Milliseconds 18
    }
    return $doc.Range($start,$caret.Start)
}

$typingLength=0
foreach($step in $steps){
    if($step.type -in 'insert','paragraph'){$typingLength+=([string]$step.text).Length}
}
# Keep character-by-character typing for ordinary drafts. For a long document,
# use several characters per frame so the animation does not take minutes.
$typingSpeed=1
if($payload.typingSpeed){$typingSpeed=[Math]::Min(10,[Math]::Max(1,[double]$payload.typingSpeed))}
$charactersPerFrame=[int]([Math]::Max(1,[Math]::Ceiling($typingLength/900))*$typingSpeed)
$script:selection=$word.Selection.Range.Duplicate
$script:cursor=$script:selection.Duplicate
$script:cursor.Collapse(1)
$completed=if($createdDocument){1}else{0}
$editing=$false
$undoStarted=$false
$fileWriting=$false
$script:typingInterrupted=$false
$writtenStart=$null;$writtenEnd=$null
$trackWriting=(@($steps | Where-Object {$_.type -notin 'paragraph','insert'}).Count -eq 0) -or
    ($steps.Count -eq 1 -and $steps[0].type -in 'replace','format')
try {
    # Bind edits to the original ranges before any text changes. Word updates
    # these live ranges as earlier edits shift paragraph numbers and positions.
    $editRanges=@{}
    $originalSelection=$script:selection.Duplicate
    for($index=0;$index -lt $steps.Count;$index++){
        $step=$steps[$index]
        if($step.type -eq 'select'){$script:selection=(TargetRange $step).Duplicate}
        if($step.type -in 'replace','delete'){
            $range=TextEditRange $step
            foreach($prior in $editRanges.Values){
                if($range.Start -lt $prior.End -and $range.End -gt $prior.Start){throw 'These text edits overlap. Request one edit per section.'}
            }
            $editRanges[$index]=$range
        }
    }
    $script:selection=$originalSelection
    $word.UndoRecord.StartCustomRecord('C.O.D.Y. document edit')
    $undoStarted=$true
    foreach($step in $steps){
        CheckEditCancelled
        if([string]$word.ActiveWindow.Hwnd -ne $payload.target.window -or $word.ActiveDocument.FullName -cne $doc.FullName){
            throw 'The active Word document changed during editing.'
        }
        switch($step.type){
            'select' {
                $range=TargetRange $step
                $range.Select()
                $script:selection=$range.Duplicate
                $script:cursor=$range.Duplicate
                $script:cursor.Collapse(1)
            }
            'paragraph' {
                $editing=$true
                if($script:cursor.Start -gt $script:cursor.Paragraphs.Item(1).Range.Start){
                    $script:cursor.Text="`r"
                    $script:cursor.Collapse(0)
                }
                $text=([string]$step.text).Replace("`r`n","`r").Replace("`n","`r")
                $range=WriteTypedText $script:cursor ($text+"`r")
                if($range.Text -cne $text+"`r"){throw 'Word could not verify an inserted paragraph.'}
                ApplyFormat $range $step
                if($null -eq $writtenStart){$writtenStart=$range.Start};$writtenEnd=$range.End
                $script:cursor=$range.Duplicate
                $script:cursor.Collapse(0)
            }
            'insert' {
                $editing=$true
                $text=([string]$step.text).Replace("`r`n","`r").Replace("`n","`r")
                $range=WriteTypedText $script:cursor $text
                if($range.Text -cne $text){throw 'Word could not verify the typed text.'}
                if($null -eq $writtenStart){$writtenStart=$range.Start};$writtenEnd=$range.End
                $script:cursor=$range.Duplicate
                $script:cursor.Collapse(0)
            }
            'replace' {
                $range=$editRanges[$completed-$(if($createdDocument){1}else{0})]
                $editing=$true
                $text=([string]$step.text).Replace("`r`n","`r").Replace("`n","`r")
                ReviseText $range $text
                ApplyFormat $range $step
                if($step.list -eq 'bullet'){
                    foreach($paragraph in $range.Paragraphs){
                        if($paragraph.Range.ListFormat.ListType -ne 2){throw 'Word could not verify the bullet points.'}
                    }
                }
                if($null -eq $writtenStart){$writtenStart=$range.Start};$writtenEnd=$range.End
                $script:cursor=$range.Duplicate
                $script:cursor.Collapse(0)
            }
            'delete' {
                $range=$editRanges[$completed-$(if($createdDocument){1}else{0})]
                $start=$range.Start
                $length=$range.End-$range.Start
                $expectedEnd=$doc.Content.End-$length
                $editing=$true
                $range.Text=''
                if($doc.Content.End -ne $expectedEnd){throw 'Word could not verify the deleted text.'}
                $script:cursor=$doc.Range($start,$start)
            }
            'format' {
                $range=TargetRange $step
                $editing=$true
                ApplyFormat $range $step
                if($null -eq $writtenStart){$writtenStart=$range.Start};$writtenEnd=$range.End
            }
            'table' {
                $editing=$true
                if($step.replaceSource){
                    $sourceStep=@{type='replace';scope=$step.scope;paragraph=$step.paragraph;through=$step.through;start=$step.start;end=$step.end;expectedText=$step.expectedText}
                    $range=TextEditRange $sourceStep;$start=$range.Start;$range.Text='';$anchor=$doc.Range($start,$start)
                }else{$anchor=(TargetRange $step).Duplicate;$anchor.Collapse(1)}
                if($anchor.Information(12)){throw 'Place the new table outside an existing table.'}
                $data=@($step.data);$table=$doc.Tables.Add($anchor,$data.Count,@($data[0]).Count)
                for($r=0;$r -lt $data.Count;$r++){
                    for($c=0;$c -lt @($data[$r]).Count;$c++){
                        CheckEditCancelled
                        $cell=$table.Cell($r+1,$c+1);$cell.Range.Text=[string]$data[$r][$c]
                        if(([string]$cell.Range.Text).TrimEnd([char]13,[char]7) -cne [string]$data[$r][$c]){throw 'Word could not verify a table cell.'}
                    }
                }
                $table.Borders.Enable=-1;$table.AutoFitBehavior(2)
                if($step.header){$table.Rows.Item(1).HeadingFormat=-1;$table.Rows.Item(1).Range.Font.Bold=-1}
                $script:cursor=$doc.Range($table.Range.End,$table.Range.End)
            }
            'table-cell' {
                $table=CheckedTable $step.table;$cell=PlainCell $table $step.row $step.column
                $editing=$true;$cell.Range.Text=[string]$step.text
                if(([string]$cell.Range.Text).TrimEnd([char]13,[char]7) -cne [string]$step.text){throw 'Word could not verify the updated cell.'}
            }
            'table-row' {
                $table=CheckedTable $step.table
                if($step.row -gt $table.Rows.Count -or $step.row -lt 1){throw 'Choose an existing table row.'}
                if($step.cells -and @($step.cells).Count -ne $table.Columns.Count){throw 'Supply one value per table column.'}
                $editing=$true
                if($step.action -eq 'delete'){
                    if($table.Rows.Count -eq 1){throw 'Ask to remove the table to delete its final row.'}
                    $table.Rows.Item([int]$step.row).Delete()
                }else{
                    $at=[int]$step.row;if($step.action -eq 'after'){$at++}
                    $row=if($at -gt $table.Rows.Count){$table.Rows.Add()}else{$table.Rows.Add($table.Rows.Item($at))}
                    for($c=0;$c -lt @($step.cells).Count;$c++){if($null -ne $step.cells){$row.Cells.Item($c+1).Range.Text=[string]$step.cells[$c]}}
                }
            }
            'table-delete' {$table=CheckedTable $step.table;$editing=$true;$table.Delete()}
            'table-column' {
                $table=CheckedTable $step.table
                if($step.column -gt $table.Columns.Count -or $step.column -lt 1){throw 'Choose an existing table column.'}
                if($step.cells -and @($step.cells).Count -ne $table.Rows.Count){throw 'Supply one value per table row.'}
                $editing=$true
                if($step.action -eq 'delete'){
                    if($table.Columns.Count -eq 1){throw 'Ask to remove the table to delete its final column.'}
                    $table.Columns.Item([int]$step.column).Delete()
                }else{
                    $at=[int]$step.column;if($step.action -eq 'after'){$at++}
                    $column=if($at -gt $table.Columns.Count){$table.Columns.Add()}else{$table.Columns.Add($table.Columns.Item($at))}
                    for($r=0;$r -lt @($step.cells).Count;$r++){if($null -ne $step.cells){$column.Cells.Item($r+1).Range.Text=[string]$step.cells[$r]}}
                }
            }
            'table-format' {
                $table=CheckedTable $step.table;$editing=$true
                ApplyFormat $table.Range $step
                if($step.shading){$hex=[string]$step.shading;$table.Shading.BackgroundPatternColor=([Convert]::ToInt32($hex.Substring(1,2),16) + 256*[Convert]::ToInt32($hex.Substring(3,2),16) + 65536*[Convert]::ToInt32($hex.Substring(5,2),16))}
                if($null -ne $step.header){$table.Rows.Item(1).HeadingFormat=if($step.header){-1}else{0};$table.Rows.Item(1).Range.Font.Bold=if($step.header){-1}else{0}}
                if($null -ne $step.borders){$table.Borders.Enable=if($step.borders){-1}else{0}}
                if($step.autoFit){$table.AutoFitBehavior(@{fixed=0;contents=1;window=2}[[string]$step.autoFit])}
            }
            {$_ -in 'header','footer'} {
                $sections=if($step.section){@($doc.Sections.Item([int]$step.section))}else{@($doc.Sections)}
                foreach($section in $sections){
                    $part=if($step.type -eq 'header'){$section.Headers.Item(1)}else{$section.Footers.Item(1)}
                    $editing=$true
                    if($step.section -and $section.Index -gt 1){$part.LinkToPrevious=$false}
                    $part.Range.Text=[string]$step.text
                    ApplyFormat $part.Range $step
                    if(([string]$part.Range.Text).TrimEnd([char]13) -cne ([string]$step.text).TrimEnd([char]13)){throw 'Word could not verify the header or footer.'}
                }
            }
            'page-numbers' {
                $editing=$true
                foreach($section in $doc.Sections){
                    $part=if($step.location -eq 'header'){$section.Headers.Item(1)}else{$section.Footers.Item(1)}
                    if($part.PageNumbers.Count -eq 0){$part.PageNumbers.Add(@{left=0;center=1;right=2}[[string]$step.align],$true)|Out-Null}
                    if($null -ne $step.start){$part.PageNumbers.RestartNumberingAtSection=$true;$part.PageNumbers.StartingNumber=[int]$step.start}
                    if($part.PageNumbers.Count -lt 1){throw 'Word could not verify page numbering.'}
                }
            }
            {$_ -in 'comment','footnote','endnote'} {
                $range=(TargetRange $step).Duplicate
                if($step.type -eq 'comment' -and $range.Start -eq $range.End){$range=$script:selection.Paragraphs.Item(1).Range.Duplicate}
                if($range.StoryType -ne 1){throw 'Choose text in the main document for this note.'}
                $editing=$true
                if($step.type -eq 'comment'){$doc.Comments.Add($range,[string]$step.text)|Out-Null}
                else{
                    $range.Collapse(0)
                    if($step.type -eq 'footnote'){$doc.Footnotes.Add($range,[Type]::Missing,[string]$step.text)|Out-Null}
                    else{$doc.Endnotes.Add($range,[Type]::Missing,[string]$step.text)|Out-Null}
                }
            }
            'page-layout' {
                $editing=$true;$setup=$doc.PageSetup
                if($step.paper){$setup.PaperSize=@{letter=2;legal=5;a4=7}[[string]$step.paper]}
                if($step.orientation){$setup.Orientation=@{portrait=0;landscape=1}[[string]$step.orientation]}
                foreach($property in @('topMargin','bottomMargin','leftMargin','rightMargin')){if($null -ne $step.$property){$setup.$property=[single]$step.$property}}
                if($step.columns){$setup.TextColumns.SetCount([int]$step.columns)}
                if($setup.PageWidth-$setup.LeftMargin-$setup.RightMargin -lt 72){throw 'The chosen page margins leave too little text space.'}
            }
            'track-changes' {$editing=$true;$doc.TrackRevisions=[bool]$step.enabled;if([bool]$doc.TrackRevisions -ne [bool]$step.enabled){throw 'Word could not verify change tracking.'}}
            'find-replace' {$editing=$true;ReplaceMatches $step}
            'hyperlink' {
                $editing=$true;$anchor=$script:cursor.Duplicate;$anchor.Collapse(1)
                $link=$doc.Hyperlinks.Add($anchor,[string]$step.address,[Type]::Missing,[Type]::Missing,[string]$step.text)
                if(([uri]$link.Address).AbsoluteUri -cne ([uri][string]$step.address).AbsoluteUri){throw 'Word could not verify the hyperlink.'}
                $script:cursor=$link.Range.Duplicate;$script:cursor.Collapse(0)
            }
            'table-of-contents' {$editing=$true;$anchor=$script:cursor.Duplicate;$anchor.Collapse(1);$toc=$doc.TablesOfContents.Add($anchor,$true,[int]$step.from,[int]$step.to);$script:cursor=$toc.Range.Duplicate;$script:cursor.Collapse(0)}
            'update-fields' {$editing=$true;$doc.Fields.Update()|Out-Null;foreach($toc in $doc.TablesOfContents){$toc.Update()}}
            'picture' {$editing=$true;Picture $step}
            'picture-format' {$editing=$true;Picture $step}
            'page-break' {
                $editing=$true
                $script:cursor.InsertBreak(7)
                $script:cursor.Collapse(0)
            }
            'save' {
                if([string]::IsNullOrWhiteSpace($doc.Path)){throw 'Choose a .docx path with Save As first.'}
                if($undoStarted){$word.UndoRecord.EndCustomRecord();$undoStarted=$false}
                $fileWriting=$true
                $backup=$doc.FullName+'.cody-backup-'+[DateTime]::UtcNow.ToString('yyyyMMdd-HHmmssfff')
                Copy-Item -LiteralPath $doc.FullName -Destination $backup -ErrorAction Stop
                $doc.Save()
                if(!$doc.Saved){throw 'Word did not confirm saving.'}
            }
            'save-as' {
                $file=[IO.Path]::GetFullPath($step.path)
                if((Test-Path -LiteralPath $file) -and $payload.overwrite -notcontains $file){throw 'Confirm overwriting this file first.'}
                if($undoStarted){$word.UndoRecord.EndCustomRecord();$undoStarted=$false}
                $fileWriting=$true
                if(Test-Path -LiteralPath $file){Copy-Item -LiteralPath $file -Destination ($file+'.cody-backup-'+[DateTime]::UtcNow.ToString('yyyyMMdd-HHmmssfff'))}
                $alerts=$word.DisplayAlerts
                try {$word.DisplayAlerts=0;$doc.SaveAs2($file,16)}
                finally {$word.DisplayAlerts=$alerts}
                if($doc.FullName -ne $file -or !$doc.Saved){throw 'Word did not confirm Save As.'}
            }
            'export-pdf' {
                $file=[IO.Path]::GetFullPath($step.path)
                if((Test-Path -LiteralPath $file) -and $payload.overwrite -notcontains $file){throw 'Confirm overwriting this PDF first.'}
                if($undoStarted){$word.UndoRecord.EndCustomRecord();$undoStarted=$false}
                $fileWriting=$true
                if(Test-Path -LiteralPath $file){Copy-Item -LiteralPath $file -Destination ($file+'.cody-backup-'+[DateTime]::UtcNow.ToString('yyyyMMdd-HHmmssfff'))}
                $doc.ExportAsFixedFormat($file,17)
                if(!(Test-Path -LiteralPath $file) -or (Get-Item -LiteralPath $file).Length -eq 0){throw 'Word did not confirm PDF export.'}
            }
            default {throw 'Unsupported Word document step.'}
        }
        $completed++
    }
    if(!$fileWriting){CheckEditCancelled}
    if($undoStarted){$word.UndoRecord.EndCustomRecord();$undoStarted=$false}
    if([string]$word.ActiveWindow.Hwnd -eq $payload.target.window){$script:cursor.Select()}
    # Pagination can materialise layout properties in a new document. Complete
    # result metadata reads before fingerprinting the finished edit.
    $pageCount=$doc.ComputeStatistics(2);$paragraphCount=$doc.Paragraphs.Count
    $pictureCount=$doc.Shapes.Count;$inlinePictureCount=$doc.InlineShapes.Count
    $wordEdit=$null
    InitialiseDocumentMetadata $doc
    if($trackWriting -and $null -ne $writtenStart -and $writtenEnd -gt $writtenStart -and $writtenEnd-$writtenStart -le 25000){
        $wordEdit=@{document=$doc.Name;fullName=$doc.FullName;window=[string]$word.ActiveWindow.Hwnd;
            fingerprint=(Fingerprint $doc);start=[int]$writtenStart;end=[int]$writtenEnd;text=[string]$doc.Range($writtenStart,$writtenEnd).Text}
    }
    $wordContext=@{document=$doc.Name;fullName=$doc.FullName;window=[string]$word.ActiveWindow.Hwnd;fingerprint=(Fingerprint $doc)}
    if($editing -and !$fileWriting -and $wordContext.fingerprint -cne $payload.target.fingerprint -and
       @($steps | Where-Object {$_.type -in 'track-changes','update-fields'}).Count -eq 0){$wordContext.undoFingerprint=$payload.target.fingerprint}
    @{ok=$true;completed=$completed;document=$doc.Name;execution='Word COM';message='Word document updated.';
      wordContext=$wordContext;
      wordEdit=$wordEdit;
      paragraphs=$paragraphCount;pictures=$pictureCount;inlinePictures=$inlinePictureCount;
      pages=$pageCount}|ConvertTo-Json -Depth 6 -Compress
}catch{
    $failure=$_.Exception.Message
    $cancelled=$_.Exception -is [OperationCanceledException]
    if($undoStarted){$word.UndoRecord.EndCustomRecord();$undoStarted=$false}
    if($createdDocument -and !$fileWriting){
        $discard=0;$doc.Close([ref]$discard);if($previousDocument){$previousDocument.Activate()}
        if($cancelled){@{ok=$true;cancelled=$true}|ConvertTo-Json -Compress;return}
        throw ($failure+' The unfinished new document was discarded.')
    }
    if($script:typingInterrupted){throw $failure}
    if($editing -and !$fileWriting){
        if((Fingerprint $doc) -ceq $payload.target.fingerprint){
            if($null -ne $payload.target.saved){$doc.Saved=[bool]$payload.target.saved}
            if($cancelled){@{ok=$true;cancelled=$true}|ConvertTo-Json -Compress;return}
            throw ($failure+' No document edits were applied.')
        }
        try {
            $undone=$doc.Undo(1)
            if(!$undone -or (Fingerprint $doc) -cne $payload.target.fingerprint){
                throw 'Word could not verify Undo.'
            }
            if($null -ne $payload.target.saved){$doc.Saved=[bool]$payload.target.saved}
        }catch{throw ($failure+' Word could not verify a full rollback. Check the document before retrying.')}
        if($cancelled){@{ok=$true;cancelled=$true}|ConvertTo-Json -Compress;return}
        throw ($failure+' Word undid this editing batch.')
    }
    if($fileWriting){throw ($failure+' Some edits or file writes may have completed. Check the document before retrying.')}
    if($cancelled){@{ok=$true;cancelled=$true}|ConvertTo-Json -Compress;return}
    throw $failure
}
