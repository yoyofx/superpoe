# The frozen Windows preview reads v1 saved searches and at most one Live target per realm.
$rollbackProfileFiles = [ordered]@{
    'build-library.v1.json' = 128000000
    'settings.v1.json' = 4096
    'reference-sites-v1.json' = 256KB
    'market-searches\cn.json' = 512000
    'market-searches\global.json' = 512000
    'market-searches\live-targets\cn.json' = 512000
    'market-searches\live-targets\global.json' = 512000
}

function Get-ProfileItem([string]$path, [switch]$Directory) {
    try { $item = Get-Item -LiteralPath $path -Force -ErrorAction Stop }
    catch [System.Management.Automation.ItemNotFoundException] { return }
    if ($item.PSIsContainer -ne $Directory.IsPresent -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'The NSH profile path contains a link or an unexpected file or directory.'
    }
    return $item
}

function Assert-ProfileDirectories([string]$path) {
    for ($directory = $path; $directory; $directory = [IO.Path]::GetDirectoryName($directory)) {
        [void](Get-ProfileItem $directory -Directory)
    }
}

function Read-ProfileJson($file, [long]$limit) {
    if ($file.Length -gt $limit) { throw "The profile file $($file.Name) is too large." }
    try {
        $utf8 = New-Object Text.UTF8Encoding($false, $true)
        $text = $utf8.GetString([IO.File]::ReadAllBytes($file.FullName))
        if (!$text.TrimStart().StartsWith('{')) { throw 'Expected an object' }
        return ConvertFrom-Json -InputObject $text -ErrorAction Stop
    } catch {
        throw "The profile file $($file.Name) is not a readable UTF-8 JSON object."
    }
}

function Test-ProfileVersionOne($value) {
    return ($value -is [int] -or $value -is [long]) -and $value -eq 1
}

function Assert-LegacySearch($search, [string]$realm) {
    $fields = @('schemaVersion', 'realm', 'league', 'id', 'body')
    if ($search -isnot [pscustomobject] -or !(Test-ProfileVersionOne $search.schemaVersion) -or $search.realm -cne $realm -or
        $search.league -isnot [string] -or !$search.league.Trim() -or $search.id -isnot [string] -or !$search.id -or
        $search.body -isnot [pscustomobject] -or $search.body.query -isnot [pscustomobject] -or
        @($search.PSObject.Properties.Name | Where-Object { $_ -cnotin $fields }).Count) {
        throw 'The rollback profile requires a v1 saved search with conditions in its original realm.'
    }
}

function Assert-LegacyLibrary($library) {
    if (!(Test-ProfileVersionOne $library.schemaVersion) -or $library.builds -isnot [array]) {
        throw 'The rollback profile requires a v1 build library.'
    }
    if ($null -ne $library.settings) {
        $settings = $library.settings
        $fields = @('language', 'defaultRealm', 'confirmUnsavedExit')
        if ($settings -isnot [pscustomobject] -or @($settings.PSObject.Properties).Count -ne 3 -or
            $settings.language -cnotin @('en', 'zh-rCN', 'zh-rTW', 'ko-KR') -or
            $settings.defaultRealm -cnotin @('cn', 'global') -or $settings.confirmUnsavedExit -isnot [bool] -or
            @($settings.PSObject.Properties.Name | Where-Object { $_ -cnotin $fields }).Count) {
            throw 'The build library settings are not in the v1 format.'
        }
    }
    if ($library.PSObject.Properties['liveTargets']) {
        if ($library.liveTargets -isnot [array]) { throw 'The Live target list is not in the v1 format.' }
        if (@($library.liveTargets | Where-Object { $_ -is [pscustomobject] -and $_.PSObject.Properties['priority'] }).Count) {
            throw 'The rollback version cannot read Live target priorities. Choose a profile saved before migration.'
        }
        $realms = @{}
        foreach ($target in $library.liveTargets) {
            if ($target -isnot [pscustomobject] -or @($target.PSObject.Properties).Count -ne 3 -or
                $target.realm -cnotin @('cn', 'global') -or $target.league -isnot [string] -or !$target.league.Trim() -or
                $target.body -isnot [pscustomobject] -or $target.body.query -isnot [pscustomobject] -or $realms.ContainsKey($target.realm) -or
                @($target.PSObject.Properties.Name | Where-Object { $_ -cnotin @('realm', 'league', 'body') }).Count) {
                throw 'The rollback profile supports only one v1 Live target per realm.'
            }
            $realms[$target.realm] = $true
        }
    }
    # Reject fields the old reader would silently drop on its next write.
    $fields = @('schemaVersion', 'builds', 'settings', 'referenceSites', 'marketFavorites', 'deletedLegacyMarketFavorites',
        'archivedMarketFavorites', 'marketFavoriteTags', 'marketFavoriteNotes', 'importedMarketSearches', 'marketFolders',
        'marketFolderMemberships', 'customEquipment', 'buildEquipment', 'buildEquipmentTags', 'buildEquipmentNotes',
        'archivedBuildEquipment', 'buildFolders', 'customFolders', 'liveTargets')
    if (@($library.PSObject.Properties.Name | Where-Object { $_ -cnotin $fields }).Count) {
        throw 'The build library has fields outside the v1 rollback format, such as newer search collections or folders.'
    }
    if ($library.PSObject.Properties['importedMarketSearches']) {
        if ($library.importedMarketSearches -isnot [pscustomobject]) { throw 'The imported search map is not in the v1 format.' }
        foreach ($entry in $library.importedMarketSearches.PSObject.Properties) {
            if ($entry.Name -cnotin @('cn', 'global')) { throw 'The imported search map has an unsupported realm.' }
            Assert-LegacySearch $entry.Value $entry.Name
        }
    }
}

function Read-RollbackProfile([string]$root) {
    Assert-ProfileDirectories $root
    foreach ($relative in $rollbackProfileFiles.Keys) {
        $path = Join-Path $root $relative
        Assert-ProfileDirectories ([IO.Path]::GetDirectoryName($path))
        $file = Get-ProfileItem $path
        if (!$file) { continue }
        $json = Read-ProfileJson $file $rollbackProfileFiles[$relative]
        switch ($relative) {
            'build-library.v1.json' { Assert-LegacyLibrary $json }
            'settings.v1.json' {
                if (!(Test-ProfileVersionOne $json.schemaVersion)) { throw 'The settings file is not in the v1 format.' }
            }
            'reference-sites-v1.json' {
                if (!(Test-ProfileVersionOne $json.version) -or $json.sites -isnot [array]) { throw 'The reference sites are not in the v1 format.' }
            }
            default { Assert-LegacySearch $json ([IO.Path]::GetFileNameWithoutExtension($file.Name)) }
        }
        $relative
    }
}

function Get-RollbackProfile {
    if (!$env:APPDATA -or ![IO.Path]::IsPathRooted($env:APPDATA)) { throw 'APPDATA must identify the NSH profile location.' }
    $active = Join-Path ([IO.Path]::GetFullPath($env:APPDATA)) 'SuperPoE2 NSH Preview'
    Assert-ProfileDirectories $active
    $source = $env:SUPERPOE_NSH_ROLLBACK_PROFILE
    if (![string]::IsNullOrWhiteSpace($source)) {
        if ($source -notmatch '^(?:[a-zA-Z]:[\\/]|\\\\[^?.\\][^\\]*\\[^\\]+)') { throw 'Choose an absolute folder path for the older NSH profile.' }
        $source = [IO.Path]::GetFullPath($source)
        $sourcePrefix = $source.TrimEnd('\') + '\'
        if ($sourcePrefix.StartsWith($active + '\', [StringComparison]::OrdinalIgnoreCase) -or
            ($active + '\').StartsWith($sourcePrefix, [StringComparison]::OrdinalIgnoreCase)) {
            throw 'Choose a separate copy outside the active NSH profile folder.'
        }
        $files = @(Read-RollbackProfile $source)
        if (!$files.Count) { throw 'The selected folder has no supported NSH profile files.' }
        return [pscustomobject]@{ Active = $active; Source = $source; Files = $files }
    }
    [void](Read-RollbackProfile $active)
    return [pscustomobject]@{ Active = $active; Source = $null; Files = @() }
}
