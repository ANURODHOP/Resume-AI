$ErrorActionPreference = "Stop"
$word = New-Object -ComObject Word.Application
$word.Visible = $false
$word.DisplayAlerts = 0
$doc = $word.Documents.Open("C:/IMP/B-project/Resume/resonance-ai/apps/api/temp/d0ad4a56-ef89-4f63-900f-ee30910f65ac.pdf")
$doc.SaveAs2([ref]"C:/IMP/B-project/Resume/resonance-ai/apps/api/temp/d0ad4a56-ef89-4f63-900f-ee30910f65ac.docx", [ref]16)
$doc.Close([ref]$false)
$word.Quit()
[System.Runtime.InteropServices.Marshal]::ReleaseComObject($word) | Out-Null