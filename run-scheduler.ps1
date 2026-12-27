$startTime = Get-Date
$endTime = $startTime.AddHours(5)

# Chu kỳ 3 phút
$intervalSeconds = 120
# $intervalSeconds = 180

# Lần chạy đầu tiên
$nextRun = $startTime

Write-Host ""
Write-Host "========================================"
Write-Host "BAT DAU SCHEDULER"
Write-Host "Bat dau : $($startTime.ToString('dd/MM/yyyy HH:mm:ss'))"
Write-Host "Ket thuc: $($endTime.ToString('dd/MM/yyyy HH:mm:ss'))"
Write-Host "Chu ky  : 3 phut"
Write-Host "========================================"

while ($nextRun -lt $endTime) {

    # Chờ đến đúng thời điểm chạy
    $waitSeconds = ($nextRun - (Get-Date)).TotalSeconds

    if ($waitSeconds -gt 0) {
        Write-Host ""
        Write-Host "Lan tiep theo: $($nextRun.ToString('HH:mm:ss'))"
        Start-Sleep -Seconds ([math]::Ceiling($waitSeconds))
    }


    # Nếu đã quá thời gian kết thúc thì dừng
    if ((Get-Date) -ge $endTime) {
        break
    }


    Write-Host ""
    Write-Host "========================================"
    Write-Host "CHAY: $(Get-Date -Format 'HH:mm:ss')"
    Write-Host "========================================"

    node .\index.js


    # Mốc tiếp theo luôn +3 phút
    # tính từ lịch ban đầu
    $nextRun = $nextRun.AddSeconds($intervalSeconds)


    # Nếu chương trình chạy lâu và đã bỏ lỡ một mốc,
    # bỏ qua mốc cũ để không chạy dồn.
    while ($nextRun -le (Get-Date)) {
        $nextRun =
            $nextRun.AddSeconds($intervalSeconds)
    }
}

Write-Host ""
Write-Host "========================================"
Write-Host "DA CHAY DU 1 TIENG"
Write-Host "Ket thuc: $(Get-Date -Format 'dd/MM/yyyy HH:mm:ss')"
Write-Host "========================================"