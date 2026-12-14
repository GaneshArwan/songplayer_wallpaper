param(
    [Parameter(Mandatory = $true)]
    [string]$Filter,

    [int]$Multiple = 0
)

if (-not [Environment]::UserInteractive) {
    exit 2
}

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$owner = New-Object System.Windows.Forms.Form
$owner.TopMost = $true
$owner.StartPosition = [System.Windows.Forms.FormStartPosition]::Manual
$owner.Location = New-Object System.Drawing.Point(-32000, -32000)
$owner.Size = New-Object System.Drawing.Size(1, 1)
$owner.ShowInTaskbar = $false

$dlg = New-Object System.Windows.Forms.OpenFileDialog
$dlg.Filter = $Filter
$dlg.Multiselect = ($Multiple -eq 1)

$res = $dlg.ShowDialog($owner)
$owner.Dispose()

if ($res -eq [System.Windows.Forms.DialogResult]::OK) {
    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
    ConvertTo-Json -InputObject @($dlg.FileNames) -Compress
}
