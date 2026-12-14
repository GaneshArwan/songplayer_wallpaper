param(
    [Parameter(Mandatory = $true)]
    [string]$DefaultName,
    [string]$InitialDir = ""
)
if (-not [Environment]::UserInteractive) { exit 2 }
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.StartPosition = [System.Windows.Forms.FormStartPosition]::Manual
$owner.Location = New-Object System.Drawing.Point(-32000, -32000)
$owner.Size = New-Object System.Drawing.Size(1, 1)
$owner.ShowInTaskbar = $false
$dlg = New-Object System.Windows.Forms.SaveFileDialog
$dlg.Filter = "SongPlayer Backup (*.spbackup)|*.spbackup"
$dlg.DefaultExt = "spbackup"
$dlg.AddExtension = $true
$dlg.OverwritePrompt = $true
$dlg.FileName = $DefaultName
if ($InitialDir -and (Test-Path -LiteralPath $InitialDir)) {
    $dlg.InitialDirectory = $InitialDir
}
$res = $dlg.ShowDialog($owner)
$owner.Dispose()
if ($res -eq [System.Windows.Forms.DialogResult]::OK) {
    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
    ConvertTo-Json -InputObject $dlg.FileName -Compress
}
