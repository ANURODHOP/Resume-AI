$ErrorActionPreference = "Stop"
$word = New-Object -ComObject Word.Application
$word.Visible = $false
$word.DisplayAlerts = 0
$doc = $word.Documents.Open("C:/IMP/B-project/Resume/resonance-ai/apps/api/temp/ba01070a-6709-42a7-943c-bfe4da4fe2ff.pdf")
$doc.SaveAs2([ref]"C:/IMP/B-project/Resume/resonance-ai/apps/api/temp/ba01070a-6709-42a7-943c-bfe4da4fe2ff.docx", [ref]16)
$doc.Close([ref]$false)
$word.Quit()
[System.Runtime.InteropServices.Marshal]::ReleaseComObject($word) | Out-Null