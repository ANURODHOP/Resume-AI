$ErrorActionPreference = "Stop"
$word = New-Object -ComObject Word.Application
$word.Visible = $false
$word.DisplayAlerts = 0
$doc = $word.Documents.Open("C:/IMP/B-project/Resume/resonance-ai/apps/api/temp/aa370e50-f14a-4adc-b257-94be1baf4f21.pdf")
$doc.SaveAs2([ref]"C:/IMP/B-project/Resume/resonance-ai/apps/api/temp/aa370e50-f14a-4adc-b257-94be1baf4f21.docx", [ref]16)
$doc.Close([ref]$false)
$word.Quit()
[System.Runtime.InteropServices.Marshal]::ReleaseComObject($word) | Out-Null