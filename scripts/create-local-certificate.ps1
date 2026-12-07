param([string]$DataDirectory = (Join-Path $PSScriptRoot '..\.local'), [string]$LanAddress = '', [switch]$TrustCurrentUser)
$ErrorActionPreference = 'Stop'
$orbitTlsDirectory = [IO.Path]::GetFullPath((Join-Path $DataDirectory 'tls'))
[IO.Directory]::CreateDirectory($orbitTlsDirectory) | Out-Null
$orbitKeyPath = Join-Path $orbitTlsDirectory 'orbit-key.pem'
$orbitCertPath = Join-Path $orbitTlsDirectory 'orbit-cert.pem'
if ((Test-Path -LiteralPath $orbitKeyPath) -or (Test-Path -LiteralPath $orbitCertPath)) { throw 'Já existe um certificado. Preserve os arquivos antes de gerar outro.' }
$orbitRsa = [Security.Cryptography.RSA]::Create(2048)
try {
  $orbitRequest = [Security.Cryptography.X509Certificates.CertificateRequest]::new('CN=Orbit Local', $orbitRsa, [Security.Cryptography.HashAlgorithmName]::SHA256, [Security.Cryptography.RSASignaturePadding]::Pkcs1)
  $orbitSan = [Security.Cryptography.X509Certificates.SubjectAlternativeNameBuilder]::new()
  $orbitSan.AddDnsName('localhost'); $orbitSan.AddIpAddress([Net.IPAddress]::Parse('127.0.0.1'))
  if ($LanAddress) { $orbitSan.AddIpAddress([Net.IPAddress]::Parse($LanAddress)) }
  $orbitRequest.CertificateExtensions.Add($orbitSan.Build())
  $orbitRequest.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509BasicConstraintsExtension]::new($false,$false,0,$true))
  $orbitRequest.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509KeyUsageExtension]::new([Security.Cryptography.X509Certificates.X509KeyUsageFlags]::DigitalSignature -bor [Security.Cryptography.X509Certificates.X509KeyUsageFlags]::KeyEncipherment,$true))
  $orbitEku = [Security.Cryptography.OidCollection]::new(); $orbitEku.Add([Security.Cryptography.Oid]::new('1.3.6.1.5.5.7.3.1')) | Out-Null
  $orbitRequest.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509EnhancedKeyUsageExtension]::new($orbitEku,$false))
  $orbitCertificate = $orbitRequest.CreateSelfSigned([DateTimeOffset]::UtcNow.AddMinutes(-5),[DateTimeOffset]::UtcNow.AddDays(365))
  [IO.File]::WriteAllText($orbitKeyPath,$orbitRsa.ExportPkcs8PrivateKeyPem())
  [IO.File]::WriteAllText($orbitCertPath,$orbitCertificate.ExportCertificatePem())
  if ($TrustCurrentUser) { Import-Certificate -FilePath $orbitCertPath -CertStoreLocation 'Cert:\CurrentUser\Root' | Out-Null }
  Write-Output "Certificado de servidor gerado, sem autoridade de certificação: $($orbitCertificate.Thumbprint)"
} finally { $orbitRsa.Dispose() }
