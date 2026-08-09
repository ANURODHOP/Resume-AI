$ErrorActionPreference = "Stop"
$word = New-Object -ComObject Word.Application
$word.Visible = $false
$word.DisplayAlerts = 0
$doc = $word.Documents.Open("C:/IMP/B-project/Resume/resonance-ai/apps/api/temp/a7c537c3-ca84-40ee-a5fc-83dd71e461ca.pdf")
$doc.SaveAs2([ref]"C:/IMP/B-project/Resume/resonance-ai/apps/api/temp/a7c537c3-ca84-40ee-a5fc-83dd71e461ca.docx", [ref]16)
$doc.Close([ref]$false)
$word.Quit()
[System.Runtime.InteropServices.Marshal]::ReleaseComObject($word) | Out-Null