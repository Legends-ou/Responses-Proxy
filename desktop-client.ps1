Add-Type -AssemblyName PresentationFramework
Add-Type -AssemblyName PresentationCore
Add-Type -AssemblyName WindowsBase
Add-Type -AssemblyName System.Xaml

$script:AppRoot = Split-Path -Parent $PSCommandPath
if ($env:CONFIG_FILE) {
  $script:ConfigPath = [System.IO.Path]::GetFullPath($env:CONFIG_FILE)
} else {
  $script:ConfigPath = Join-Path $script:AppRoot "config.local.json"
}
$script:ServerScript = Join-Path $script:AppRoot "src\server.js"
$script:ServerProcess = $null
$script:ChangingToggle = $false
$script:Port = 8787

$xaml = @"
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        Title="Responses Proxy"
        Width="900"
        Height="650"
        MinWidth="820"
        MinHeight="590"
        WindowStartupLocation="CenterScreen"
        Background="#F4F7FB"
        FontFamily="Segoe UI">
  <Window.Resources>
    <Style x:Key="LabelText" TargetType="TextBlock">
      <Setter Property="Foreground" Value="#344054"/>
      <Setter Property="FontSize" Value="13"/>
      <Setter Property="FontWeight" Value="SemiBold"/>
      <Setter Property="Margin" Value="0,0,0,7"/>
    </Style>

    <Style TargetType="TextBox">
      <Setter Property="Height" Value="38"/>
      <Setter Property="Padding" Value="11,8"/>
      <Setter Property="FontSize" Value="14"/>
      <Setter Property="BorderBrush" Value="#D0D5DD"/>
      <Setter Property="BorderThickness" Value="1"/>
      <Setter Property="Background" Value="#FFFFFF"/>
      <Setter Property="Foreground" Value="#101828"/>
      <Setter Property="VerticalContentAlignment" Value="Center"/>
    </Style>

    <Style TargetType="PasswordBox">
      <Setter Property="Height" Value="38"/>
      <Setter Property="Padding" Value="11,8"/>
      <Setter Property="FontSize" Value="14"/>
      <Setter Property="BorderBrush" Value="#D0D5DD"/>
      <Setter Property="BorderThickness" Value="1"/>
      <Setter Property="Background" Value="#FFFFFF"/>
      <Setter Property="Foreground" Value="#101828"/>
      <Setter Property="VerticalContentAlignment" Value="Center"/>
    </Style>

    <Style TargetType="ComboBox">
      <Setter Property="Height" Value="38"/>
      <Setter Property="Padding" Value="8,5"/>
      <Setter Property="FontSize" Value="14"/>
      <Setter Property="BorderBrush" Value="#D0D5DD"/>
      <Setter Property="BorderThickness" Value="1"/>
      <Setter Property="Background" Value="#FFFFFF"/>
      <Setter Property="Foreground" Value="#101828"/>
    </Style>

    <Style x:Key="AppButton" TargetType="Button">
      <Setter Property="Height" Value="38"/>
      <Setter Property="Padding" Value="16,0"/>
      <Setter Property="FontSize" Value="13"/>
      <Setter Property="FontWeight" Value="SemiBold"/>
      <Setter Property="Background" Value="#FFFFFF"/>
      <Setter Property="Foreground" Value="#101828"/>
      <Setter Property="BorderBrush" Value="#D0D5DD"/>
      <Setter Property="BorderThickness" Value="1"/>
      <Setter Property="Cursor" Value="Hand"/>
      <Setter Property="Template">
        <Setter.Value>
          <ControlTemplate TargetType="Button">
            <Border x:Name="ButtonBorder"
                    Background="{TemplateBinding Background}"
                    BorderBrush="{TemplateBinding BorderBrush}"
                    BorderThickness="{TemplateBinding BorderThickness}"
                    CornerRadius="8">
              <ContentPresenter HorizontalAlignment="Center" VerticalAlignment="Center"/>
            </Border>
            <ControlTemplate.Triggers>
              <Trigger Property="IsMouseOver" Value="True">
                <Setter TargetName="ButtonBorder" Property="BorderBrush" Value="#98A2B3"/>
                <Setter TargetName="ButtonBorder" Property="Background" Value="#F9FAFB"/>
              </Trigger>
              <Trigger Property="IsPressed" Value="True">
                <Setter TargetName="ButtonBorder" Property="Background" Value="#EEF2F6"/>
              </Trigger>
            </ControlTemplate.Triggers>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
    </Style>

    <Style x:Key="PrimaryButton" TargetType="Button" BasedOn="{StaticResource AppButton}">
      <Setter Property="Background" Value="#0F766E"/>
      <Setter Property="Foreground" Value="#FFFFFF"/>
      <Setter Property="BorderBrush" Value="#0F766E"/>
    </Style>

    <Style x:Key="SwitchStyle" TargetType="ToggleButton">
      <Setter Property="Width" Value="70"/>
      <Setter Property="Height" Value="36"/>
      <Setter Property="Cursor" Value="Hand"/>
      <Setter Property="Template">
        <Setter.Value>
          <ControlTemplate TargetType="ToggleButton">
            <Grid Width="70" Height="36">
              <Border x:Name="Track" CornerRadius="18" Background="#D0D5DD"/>
              <Ellipse x:Name="Thumb"
                       Width="28"
                       Height="28"
                       Margin="4"
                       HorizontalAlignment="Left"
                       Fill="#FFFFFF">
                <Ellipse.Effect>
                  <DropShadowEffect BlurRadius="10" ShadowDepth="1" Opacity="0.22"/>
                </Ellipse.Effect>
              </Ellipse>
            </Grid>
            <ControlTemplate.Triggers>
              <Trigger Property="IsChecked" Value="True">
                <Setter TargetName="Track" Property="Background" Value="#0F766E"/>
                <Setter TargetName="Thumb" Property="HorizontalAlignment" Value="Right"/>
              </Trigger>
            </ControlTemplate.Triggers>
          </ControlTemplate>
        </Setter.Value>
      </Setter>
    </Style>
  </Window.Resources>

  <Grid Margin="28">
    <Grid.RowDefinitions>
      <RowDefinition Height="Auto"/>
      <RowDefinition Height="*"/>
    </Grid.RowDefinitions>

    <Grid Grid.Row="0" Margin="0,0,0,18">
      <Grid.ColumnDefinitions>
        <ColumnDefinition Width="*"/>
        <ColumnDefinition Width="Auto"/>
      </Grid.ColumnDefinitions>
      <StackPanel>
        <TextBlock Text="Responses Proxy" FontSize="28" FontWeight="Bold" Foreground="#101828"/>
        <TextBlock Text="Local Chat Completions bridge for a Responses-only relay" FontSize="13" Foreground="#667085" Margin="0,4,0,0"/>
      </StackPanel>
      <StackPanel Grid.Column="1" Orientation="Horizontal" VerticalAlignment="Center">
        <ToggleButton x:Name="StartToggle" Style="{StaticResource SwitchStyle}" Margin="0,0,12,0"/>
        <TextBlock x:Name="StateText" Text="Stopped" FontWeight="Bold" FontSize="14" Foreground="#B42318" VerticalAlignment="Center"/>
      </StackPanel>
    </Grid>

    <Border Grid.Row="1"
            Background="#FFFFFF"
            BorderBrush="#E4E7EC"
            BorderThickness="1"
            CornerRadius="8"
            Padding="24">
      <Grid>
        <Grid.RowDefinitions>
          <RowDefinition Height="Auto"/>
          <RowDefinition Height="Auto"/>
          <RowDefinition Height="Auto"/>
          <RowDefinition Height="Auto"/>
          <RowDefinition Height="Auto"/>
          <RowDefinition Height="*"/>
        </Grid.RowDefinitions>
        <Grid.ColumnDefinitions>
          <ColumnDefinition Width="*"/>
          <ColumnDefinition Width="138"/>
        </Grid.ColumnDefinitions>

        <StackPanel Grid.Row="0" Grid.ColumnSpan="2" Margin="0,0,0,16">
          <TextBlock Style="{StaticResource LabelText}" Text="Relay URL or /v1/responses URL"/>
          <TextBox x:Name="RelayUrlBox"/>
        </StackPanel>

        <StackPanel Grid.Row="1" Grid.ColumnSpan="2" Margin="0,0,0,16">
          <TextBlock Style="{StaticResource LabelText}" Text="Upstream API Key"/>
          <PasswordBox x:Name="UpstreamKeyBox"/>
        </StackPanel>

        <StackPanel Grid.Row="2" Grid.Column="0" Margin="0,0,12,16">
          <TextBlock Style="{StaticResource LabelText}" Text="Model"/>
          <ComboBox x:Name="ModelBox" IsEditable="True"/>
        </StackPanel>
        <Button Grid.Row="2" Grid.Column="1" x:Name="LoadModelsButton" Style="{StaticResource PrimaryButton}" Content="Load Models" VerticalAlignment="Bottom" Margin="0,0,0,16"/>

        <StackPanel Grid.Row="3" Grid.Column="0" Margin="0,0,12,16">
          <TextBlock Style="{StaticResource LabelText}" Text="OpenAI-compatible Base URL"/>
          <TextBox x:Name="BaseUrlBox" IsReadOnly="True"/>
        </StackPanel>
        <Button Grid.Row="3" Grid.Column="1" x:Name="CopyBaseButton" Style="{StaticResource AppButton}" Content="Copy URL" VerticalAlignment="Bottom" Margin="0,0,0,16"/>

        <StackPanel Grid.Row="4" Grid.Column="0" Margin="0,0,12,16">
          <TextBlock Style="{StaticResource LabelText}" Text="Forwarding API Key"/>
          <TextBox x:Name="LocalKeyBox" IsReadOnly="True"/>
        </StackPanel>
        <Grid Grid.Row="4" Grid.Column="1" Margin="0,20,0,16">
          <Grid.ColumnDefinitions>
            <ColumnDefinition Width="*"/>
            <ColumnDefinition Width="10"/>
            <ColumnDefinition Width="*"/>
          </Grid.ColumnDefinitions>
          <Button Grid.Column="0" x:Name="CopyKeyButton" Style="{StaticResource AppButton}" Content="Copy"/>
          <Button Grid.Column="2" x:Name="ResetKeyButton" Style="{StaticResource AppButton}" Content="Reset"/>
        </Grid>

        <Grid Grid.Row="5" Grid.ColumnSpan="2">
          <Grid.RowDefinitions>
            <RowDefinition Height="Auto"/>
            <RowDefinition Height="*"/>
          </Grid.RowDefinitions>
          <TextBlock x:Name="StatusText" Text="Ready." Foreground="#475467" FontSize="13" Margin="0,0,0,8"/>
          <TextBox Grid.Row="1"
                   x:Name="LogBox"
                   IsReadOnly="True"
                   VerticalScrollBarVisibility="Auto"
                   TextWrapping="Wrap"
                   FontFamily="Consolas"
                   FontSize="12"
                   Background="#101828"
                   Foreground="#F2F4F7"
                   BorderThickness="0"
                   Padding="12"/>
        </Grid>
      </Grid>
    </Border>
  </Grid>
</Window>
"@

$reader = New-Object System.Xml.XmlNodeReader ([xml]$xaml)
$window = [Windows.Markup.XamlReader]::Load($reader)

function Control {
  param([string]$Name)
  return $window.FindName($Name)
}

$RelayUrlBox = Control "RelayUrlBox"
$UpstreamKeyBox = Control "UpstreamKeyBox"
$ModelBox = Control "ModelBox"
$BaseUrlBox = Control "BaseUrlBox"
$LocalKeyBox = Control "LocalKeyBox"
$LoadModelsButton = Control "LoadModelsButton"
$CopyBaseButton = Control "CopyBaseButton"
$CopyKeyButton = Control "CopyKeyButton"
$ResetKeyButton = Control "ResetKeyButton"
$StartToggle = Control "StartToggle"
$StateText = Control "StateText"
$StatusText = Control "StatusText"
$LogBox = Control "LogBox"

function New-LocalKey {
  $bytes = New-Object byte[] 24
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  $rng.GetBytes($bytes)
  $rng.Dispose()

  $token = [Convert]::ToBase64String($bytes).TrimEnd("=").Replace("+", "-").Replace("/", "_")
  return "sk-local-$token"
}

function Read-Config {
  if (-not (Test-Path -LiteralPath $script:ConfigPath)) {
    return [pscustomobject]@{}
  }

  try {
    $text = [System.IO.File]::ReadAllText($script:ConfigPath, [System.Text.Encoding]::UTF8).TrimStart([char]0xFEFF)
    return $text | ConvertFrom-Json
  } catch {
    return [pscustomobject]@{}
  }
}

function Get-ConfigValue {
  param($Config, [string]$Name, $Default = "")

  if ($Config -and $Config.PSObject.Properties.Name -contains $Name) {
    $value = $Config.$Name
    if ($null -ne $value) {
      return $value
    }
  }

  return $Default
}

function Config-To-Hashtable {
  param($Config)

  $hash = [ordered]@{}
  if ($Config) {
    foreach ($property in $Config.PSObject.Properties) {
      $hash[$property.Name] = $property.Value
    }
  }

  return $hash
}

function Write-Config {
  param($Config)

  $json = $Config | ConvertTo-Json -Depth 8
  $encoding = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText($script:ConfigPath, "$json`n", $encoding)
}

function Save-LocalKey {
  param([string]$Key)

  $config = Config-To-Hashtable (Read-Config)
  $config["localApiKey"] = $Key
  Write-Config $config
}

function Ensure-LocalKey {
  $config = Read-Config
  $key = [string](Get-ConfigValue $config "localApiKey" "")
  if (-not [string]::IsNullOrWhiteSpace($key)) {
    return $key
  }

  $key = New-LocalKey
  Save-LocalKey $key
  return $key
}

function Normalize-EndpointUrl {
  param([string]$Url, [string]$Endpoint)

  $clean = $Url.Trim().TrimEnd("/")
  if ([string]::IsNullOrWhiteSpace($clean)) {
    return ""
  }

  $lower = $clean.ToLowerInvariant()
  if ($lower.EndsWith("/$Endpoint")) {
    return $clean
  }

  if ($lower.EndsWith("/responses")) {
    return $clean.Substring(0, $clean.Length - "/responses".Length) + "/$Endpoint"
  }

  if ($lower.EndsWith("/models")) {
    return $clean.Substring(0, $clean.Length - "/models".Length) + "/$Endpoint"
  }

  if ($lower.EndsWith("/v1")) {
    return "$clean/$Endpoint"
  }

  return "$clean/v1/$Endpoint"
}

function Base-Url {
  return "http://127.0.0.1:$script:Port/v1"
}

function Append-Log {
  param([string]$Text)

  $timestamp = Get-Date -Format "HH:mm:ss"
  $LogBox.AppendText("[$timestamp] $Text`r`n")
  $LogBox.ScrollToEnd()
}

function Set-RunningState {
  param([bool]$Running, [string]$Text)

  $script:ChangingToggle = $true
  $StartToggle.IsChecked = $Running
  $script:ChangingToggle = $false

  if ($Running) {
    $StateText.Text = "Running"
    $StateText.Foreground = "#0F766E"
  } else {
    $StateText.Text = "Stopped"
    $StateText.Foreground = "#B42318"
  }

  $StatusText.Text = $Text
}

function Get-UpstreamKey {
  $key = $UpstreamKeyBox.Password.Trim()
  if (-not [string]::IsNullOrWhiteSpace($key)) {
    return $key
  }

  $existing = Read-Config
  return [string](Get-ConfigValue $existing "upstreamApiKey" "")
}

function Load-Models {
  $modelsUrl = Normalize-EndpointUrl $RelayUrlBox.Text "models"
  $upstreamKey = Get-UpstreamKey

  if ([string]::IsNullOrWhiteSpace($modelsUrl)) {
    [System.Windows.MessageBox]::Show("Fill the relay URL first.", "Missing URL", "OK", "Warning") | Out-Null
    return $false
  }

  if ([string]::IsNullOrWhiteSpace($upstreamKey)) {
    [System.Windows.MessageBox]::Show("Fill the upstream API key first.", "Missing Key", "OK", "Warning") | Out-Null
    return $false
  }

  try {
    $StatusText.Text = "Loading models..."
    $headers = @{ Authorization = "Bearer $upstreamKey" }
    $result = Invoke-RestMethod -Method Get -Uri $modelsUrl -Headers $headers -TimeoutSec 30
    $ids = New-Object System.Collections.Generic.List[string]

    if ($result.data) {
      foreach ($item in $result.data) {
        if ($item.id) {
          [void]$ids.Add([string]$item.id)
        }
      }
    } elseif ($result -is [array]) {
      foreach ($item in $result) {
        if ($item.id) {
          [void]$ids.Add([string]$item.id)
        }
      }
    }

    if ($ids.Count -eq 0) {
      [System.Windows.MessageBox]::Show("No model id was found in the upstream response.", "No Models", "OK", "Information") | Out-Null
      $StatusText.Text = "No models found."
      return $false
    }

    $current = $ModelBox.Text
    $ModelBox.Items.Clear()
    foreach ($id in $ids) {
      [void]$ModelBox.Items.Add($id)
    }

    if ($ids.Contains($current)) {
      $ModelBox.Text = $current
    } else {
      $ModelBox.SelectedIndex = 0
    }

    Append-Log "Loaded $($ids.Count) models."
    $StatusText.Text = "Models loaded."
    return $true
  } catch {
    Append-Log "Load models failed."
    $StatusText.Text = "Load models failed."
    [System.Windows.MessageBox]::Show("Could not load models from:`r`n$modelsUrl`r`n`r`n$($_.Exception.Message)", "Load Models Failed", "OK", "Warning") | Out-Null
    return $false
  }
}

function Save-Config {
  $existing = Read-Config
  $responsesUrl = Normalize-EndpointUrl $RelayUrlBox.Text "responses"
  $modelsUrl = Normalize-EndpointUrl $RelayUrlBox.Text "models"
  $model = $ModelBox.Text.Trim()
  $upstreamKey = $UpstreamKeyBox.Password.Trim()
  $localKey = $LocalKeyBox.Text.Trim()

  if ([string]::IsNullOrWhiteSpace($upstreamKey)) {
    $upstreamKey = Get-ConfigValue $existing "upstreamApiKey" ""
  }

  if ([string]::IsNullOrWhiteSpace($localKey)) {
    $localKey = Ensure-LocalKey
  }

  if ([string]::IsNullOrWhiteSpace($responsesUrl)) {
    [System.Windows.MessageBox]::Show("Fill the relay URL first.", "Missing URL", "OK", "Warning") | Out-Null
    return $false
  }

  if ([string]::IsNullOrWhiteSpace($upstreamKey)) {
    [System.Windows.MessageBox]::Show("Fill the upstream API key first.", "Missing Key", "OK", "Warning") | Out-Null
    return $false
  }

  if ([string]::IsNullOrWhiteSpace($model)) {
    if (-not (Load-Models)) {
      [System.Windows.MessageBox]::Show("Choose a model first.", "Missing Model", "OK", "Warning") | Out-Null
      return $false
    }
    $model = $ModelBox.Text.Trim()
  }

  $config = [ordered]@{
    upstreamResponsesUrl = $responsesUrl
    upstreamModelsUrl = $modelsUrl
    defaultModel = $model
    upstreamApiKey = $upstreamKey
    localApiKey = $localKey
    upstreamStream = $false
    upstreamHeaders = @{}
    port = $script:Port
  }

  try {
    Write-Config $config
    $RelayUrlBox.Text = $responsesUrl
    $UpstreamKeyBox.Clear()
    $LocalKeyBox.Text = $localKey
    Append-Log "Config saved."
    return $true
  } catch {
    [System.Windows.MessageBox]::Show("Could not save config: $($_.Exception.Message)", "Save Error", "OK", "Error") | Out-Null
    return $false
  }
}

function Load-Config-Into-Form {
  $config = Read-Config
  $RelayUrlBox.Text = [string](Get-ConfigValue $config "upstreamResponsesUrl" "")
  $ModelBox.Text = [string](Get-ConfigValue $config "defaultModel" "")
  $BaseUrlBox.Text = Base-Url
  $LocalKeyBox.Text = Ensure-LocalKey
}

function Start-Proxy {
  if ($script:ServerProcess -and -not $script:ServerProcess.HasExited) {
    Set-RunningState $true "Proxy is already running."
    return
  }

  if ([string]::IsNullOrWhiteSpace($ModelBox.Text)) {
    if (-not (Load-Models)) {
      Set-RunningState $false "Choose a model first."
      return
    }
  }

  if (-not (Save-Config)) {
    Set-RunningState $false "Not started."
    return
  }

  try {
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    $psi.FileName = "node.exe"
    $psi.Arguments = "`"$script:ServerScript`""
    $psi.WorkingDirectory = $script:AppRoot
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.RedirectStandardOutput = $false
    $psi.RedirectStandardError = $false
    $psi.EnvironmentVariables["CONFIG_FILE"] = $script:ConfigPath

    $process = New-Object System.Diagnostics.Process
    $process.StartInfo = $psi
    $process.EnableRaisingEvents = $true
    [void]$process.Start()
    $script:ServerProcess = $process

    Set-RunningState $true "Use the base URL and forwarding key in other apps."
    Append-Log "Proxy started."
  } catch {
    Set-RunningState $false "Failed to start proxy."
    [System.Windows.MessageBox]::Show("Could not start node.exe. Make sure Node.js is installed.", "Start Error", "OK", "Error") | Out-Null
  }
}

function Stop-Proxy {
  if ($script:ServerProcess -and -not $script:ServerProcess.HasExited) {
    try {
      $script:ServerProcess.Kill()
      $script:ServerProcess.WaitForExit(1500) | Out-Null
      Append-Log "Proxy stopped."
    } catch {
      Append-Log "Stop failed: $($_.Exception.Message)"
    }
  }

  Set-RunningState $false "Proxy stopped."
}

$LoadModelsButton.Add_Click({ [void](Load-Models) })

$ModelBox.Add_DropDownOpened({
  if ($ModelBox.Items.Count -eq 0) {
    [void](Load-Models)
  }
})

$CopyBaseButton.Add_Click({
  [System.Windows.Clipboard]::SetText($BaseUrlBox.Text)
  Append-Log "Base URL copied."
})

$CopyKeyButton.Add_Click({
  [System.Windows.Clipboard]::SetText($LocalKeyBox.Text)
  Append-Log "Forwarding key copied."
})

$ResetKeyButton.Add_Click({
  $newKey = New-LocalKey
  Save-LocalKey $newKey
  $LocalKeyBox.Text = $newKey
  Append-Log "Forwarding key reset."

  if ($script:ServerProcess -and -not $script:ServerProcess.HasExited) {
    Stop-Proxy
    Start-Proxy
  }
})

$StartToggle.Add_Checked({
  if (-not $script:ChangingToggle) {
    Start-Proxy
  }
})

$StartToggle.Add_Unchecked({
  if (-not $script:ChangingToggle) {
    Stop-Proxy
  }
})

$timer = New-Object System.Windows.Threading.DispatcherTimer
$timer.Interval = [TimeSpan]::FromMilliseconds(800)
$timer.Add_Tick({
  if ($script:ServerProcess -and $script:ServerProcess.HasExited -and $StartToggle.IsChecked) {
    Set-RunningState $false "Proxy exited."
    Append-Log "Proxy exited."
  }
})
$timer.Start()

$window.Add_Closing({ Stop-Proxy })

Load-Config-Into-Form
Set-RunningState $false "Ready."
Append-Log "Desktop app ready."

if ($env:PROXY_CLIENT_VALIDATE -eq "1") {
  Write-Output "desktop-client loaded OK"
  exit 0
}

[void]$window.ShowDialog()
