#Requires -Version 7.4
# Offline historical reconstruction only. No sign-in, publisher or user data.
param(
    [Parameter(Mandatory)][string]$Release,
    [Parameter(Mandatory)][string]$Destination
)
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'evsign/Stages.ps1')
$project=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$folder=[IO.Path]::GetFullPath($Release)
$relative=[IO.Path]::GetRelativePath($project,$folder).Replace('\','/')
if($relative -cnotmatch '^releases/\d+\.\d+\.\d+(/[a-z0-9-]+)?$'){throw 'Expected a local release directory'}
Read-CloudigPublishedProgram $folder $Destination
