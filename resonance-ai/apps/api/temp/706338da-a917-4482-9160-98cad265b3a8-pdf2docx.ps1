$ErrorActionPreference = "Stop"
$word = New-Object -ComObject Word.Application
$word.Visible = $false
$word.DisplayAlerts = 0
$doc = $word.Documents.Open("C:/IMP/B-project/Resume/resonance-ai/apps/api/temp/706338da-a917-4482-9160-98cad265b3a8.pdf")
$doc.SaveAs2([ref]"C:/IMP/B-project/Resume/resonance-ai/apps/api/temp/706338da-a917-4482-9160-98cad265b3a8.docx", [ref]16)
$doc.Close([ref]$false)
$word.Quit()
[System.Runtime.InteropServices.Marshal]::ReleaseComObject($word) | Out-Null