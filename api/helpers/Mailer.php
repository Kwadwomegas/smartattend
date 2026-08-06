<?php
// ============================================================
// SmartAttend — SMTP Mailer (no external dependencies)
// ============================================================
// Configure via constants in config/app.php:
//   MAIL_HOST, MAIL_PORT, MAIL_USERNAME, MAIL_PASSWORD,
//   MAIL_ENCRYPTION (tls | ssl | none), MAIL_FROM_ADDRESS, MAIL_FROM_NAME
// ============================================================

class Mailer {

    // ── Public entry-point ──────────────────────────────────────────────────

    /**
     * Send an email. Returns true on success, false on failure (errors logged).
     * Never throws — a mail failure must not abort a user-facing request.
     */
    public static function send(
        string $toAddress,
        string $toName,
        string $subject,
        string $htmlBody,
        string $textBody = ''
    ): bool {
        if (!defined('MAIL_HOST') || !MAIL_HOST) {
            error_log("[Mailer] MAIL_HOST not configured — skipping email to $toAddress (subject: $subject)");
            return false;
        }
        try {
            return self::smtpSend($toAddress, $toName, $subject, $htmlBody, $textBody);
        } catch (\Throwable $e) {
            error_log("[Mailer] Failed to send to $toAddress: " . $e->getMessage());
            return false;
        }
    }

    // ── Email templates ─────────────────────────────────────────────────────

    /**
     * Welcome email sent when HR creates a new employee account.
     * Includes login credentials and a notice that a password reset is required.
     */
    public static function sendWelcome(
        string $toAddress,
        string $toName,
        string $tempPassword,
        string $orgName
    ): bool {
        $appUrl  = defined('APP_URL') ? APP_URL : 'http://localhost/Attendance';
        $subject = "Welcome to {$orgName} — Your SmartAttend Account Details";
        $safeAddr = htmlspecialchars($toAddress, ENT_QUOTES, 'UTF-8');
        $safePass = htmlspecialchars($tempPassword, ENT_QUOTES, 'UTF-8');
        $safeName = htmlspecialchars($toName, ENT_QUOTES, 'UTF-8');
        $safeOrg  = htmlspecialchars($orgName, ENT_QUOTES, 'UTF-8');
        $safeUrl  = htmlspecialchars($appUrl, ENT_QUOTES, 'UTF-8');

        $html = self::wrapTemplate("Your SmartAttend account is ready", "
            <h2 style='color:#4F6CF7;margin:0 0 8px;font-size:20px'>Welcome to SmartAttend!</h2>
            <p style='color:#374151;margin:0 0 20px'>Hi <strong>{$safeName}</strong>,</p>
            <p style='color:#374151;line-height:1.6;margin:0 0 24px'>
              Your SmartAttend attendance account has been created for
              <strong>{$safeOrg}</strong>. Use the credentials below to sign in.
            </p>

            <table style='width:100%;border-collapse:collapse;background:#f9fafb;
                          border-radius:8px;overflow:hidden;margin-bottom:20px'>
              <tr>
                <td style='padding:12px 16px;color:#6b7280;font-size:13px;
                            border-bottom:1px solid #e5e7eb;white-space:nowrap'>Email</td>
                <td style='padding:12px 16px;font-weight:600;border-bottom:1px solid #e5e7eb;
                            word-break:break-all'>{$safeAddr}</td>
              </tr>
              <tr>
                <td style='padding:12px 16px;color:#6b7280;font-size:13px;white-space:nowrap'>
                  Temp Password</td>
                <td style='padding:12px 16px;font-weight:700;font-family:monospace;
                            font-size:16px;letter-spacing:2px;color:#4F6CF7'>{$safePass}</td>
              </tr>
            </table>

            <div style='background:#FEF9C3;border:1px solid #EAB308;border-radius:8px;
                        padding:14px 16px;margin-bottom:28px'>
              <p style='margin:0;color:#713F12;font-size:13px;line-height:1.5'>
                <strong>⚠ Action required:</strong> You will be asked to set a new password
                the first time you sign in. Keep this email safe until you have logged in.
              </p>
            </div>

            <a href='{$safeUrl}'
               style='display:inline-block;background:#4F6CF7;color:#ffffff;text-decoration:none;
                      padding:13px 30px;border-radius:8px;font-weight:600;font-size:15px'>
              Sign In Now →
            </a>
        ");

        $text = "Welcome to SmartAttend — {$orgName}\n"
              . str_repeat('-', 40) . "\n\n"
              . "Hi {$toName},\n\n"
              . "Your SmartAttend account has been created.\n\n"
              . "Email:             {$toAddress}\n"
              . "Temporary Password: {$tempPassword}\n\n"
              . "IMPORTANT: You must set a new password on your first login.\n\n"
              . "Sign in at: {$appUrl}\n";

        return self::send($toAddress, $toName, $subject, $html, $text);
    }

    /**
     * Announcement notification — sent to every user targeted by a new
     * organization announcement (all staff, or the specific roles selected).
     */
    public static function sendAnnouncement(
        string $toAddress,
        string $toName,
        string $title,
        string $body,
        string $orgName,
        string $priority = 'normal'
    ): bool {
        $safeTitle = htmlspecialchars($title, ENT_QUOTES, 'UTF-8');
        $safeBody  = nl2br(htmlspecialchars($body, ENT_QUOTES, 'UTF-8'));
        $safeOrg   = htmlspecialchars($orgName, ENT_QUOTES, 'UTF-8');
        $safeName  = htmlspecialchars($toName, ENT_QUOTES, 'UTF-8');
        $appUrl    = defined('APP_URL') ? APP_URL : 'http://localhost/Attendance';

        $badgeColor = $priority === 'urgent' ? '#EF4444' : ($priority === 'high' ? '#F59E0B' : '#4F6CF7');
        $badgeLabel = strtoupper($priority);
        $subject    = ($priority === 'urgent' ? '🔴 ' : '') . "[{$orgName}] {$title}";

        $html = self::wrapTemplate("New announcement from {$orgName}", "
            <span style='display:inline-block;background:{$badgeColor};color:#fff;font-size:11px;
                        font-weight:700;letter-spacing:0.5px;padding:4px 10px;border-radius:20px;
                        margin-bottom:14px'>{$badgeLabel}</span>
            <h2 style='color:#111827;margin:0 0 12px;font-size:20px'>{$safeTitle}</h2>
            <p style='color:#374151;margin:0 0 6px'>Hi <strong>{$safeName}</strong>,</p>
            <p style='color:#374151;line-height:1.6;margin:0 0 24px;white-space:pre-wrap'>{$safeBody}</p>
            <a href='{$appUrl}'
               style='display:inline-block;background:#4F6CF7;color:#ffffff;text-decoration:none;
                      padding:12px 26px;border-radius:8px;font-weight:600;font-size:14px'>
              View in SmartAttend →
            </a>
        ");

        $text = "[{$orgName}] {$title}\n"
              . str_repeat('-', 40) . "\n\n"
              . "Hi {$toName},\n\n"
              . "{$body}\n\n"
              . "View in SmartAttend: {$appUrl}\n";

        return self::send($toAddress, $toName, $subject, $html, $text);
    }

    /**
     * Supervisor spot check — an immediate presence verification has just been
     * requested for this employee; they must respond within the window.
     */
    public static function sendPresenceSpotCheck(
        string $toAddress,
        string $toName,
        string $orgName,
        int $responseWindowMin
    ): bool {
        $appUrl   = defined('APP_URL') ? APP_URL : 'http://localhost/Attendance';
        $safeName = htmlspecialchars($toName, ENT_QUOTES, 'UTF-8');
        $safeOrg  = htmlspecialchars($orgName, ENT_QUOTES, 'UTF-8');
        $subject  = "⚠ Presence verification required — {$orgName}";

        $html = self::wrapTemplate("Presence verification required", "
            <span style='display:inline-block;background:#EF4444;color:#fff;font-size:11px;
                        font-weight:700;letter-spacing:0.5px;padding:4px 10px;border-radius:20px;
                        margin-bottom:14px'>ACTION NEEDED</span>
            <h2 style='color:#111827;margin:0 0 12px;font-size:20px'>Verify your presence now</h2>
            <p style='color:#374151;margin:0 0 6px'>Hi <strong>{$safeName}</strong>,</p>
            <p style='color:#374151;line-height:1.6;margin:0 0 24px'>
              Your supervisor at <strong>{$safeOrg}</strong> has requested an immediate presence
              check. Please log in to SmartAttend and complete the verification within
              <strong>{$responseWindowMin} minutes</strong>, or it will be recorded as missed.
            </p>
            <a href='{$appUrl}'
               style='display:inline-block;background:#EF4444;color:#ffffff;text-decoration:none;
                      padding:12px 26px;border-radius:8px;font-weight:600;font-size:14px'>
              Log In &amp; Verify Now →
            </a>
        ");

        $text = "Presence verification required — {$orgName}\n"
              . str_repeat('-', 40) . "\n\n"
              . "Hi {$toName},\n\n"
              . "Your supervisor has requested an immediate presence check. Please log in to "
              . "SmartAttend and verify within {$responseWindowMin} minutes, or it will be recorded as missed.\n\n"
              . "Log in: {$appUrl}\n";

        return self::send($toAddress, $toName, $subject, $html, $text);
    }

    /**
     * Sent once at clock-in when random mid-shift presence checks have been
     * scheduled for the employee's shift — informational, not urgent.
     */
    public static function sendPresenceScheduled(
        string $toAddress,
        string $toName,
        string $orgName,
        int $checkCount
    ): bool {
        $appUrl   = defined('APP_URL') ? APP_URL : 'http://localhost/Attendance';
        $safeName = htmlspecialchars($toName, ENT_QUOTES, 'UTF-8');
        $safeOrg  = htmlspecialchars($orgName, ENT_QUOTES, 'UTF-8');
        $plural   = $checkCount === 1 ? 'check' : 'checks';
        $subject  = "Presence checks scheduled for your shift — {$orgName}";

        $html = self::wrapTemplate("Presence checks scheduled", "
            <h2 style='color:#111827;margin:0 0 12px;font-size:20px'>Heads up for today's shift</h2>
            <p style='color:#374151;margin:0 0 6px'>Hi <strong>{$safeName}</strong>,</p>
            <p style='color:#374151;line-height:1.6;margin:0 0 24px'>
              As part of <strong>{$safeOrg}</strong>'s attendance policy, you'll receive
              <strong>{$checkCount} presence verification {$plural}</strong> at random
              times during your shift today. When one appears in SmartAttend, please
              respond promptly with your location (and a quick face scan if required)
              to confirm you're on the job.
            </p>
            <a href='{$appUrl}'
               style='display:inline-block;background:#4F6CF7;color:#ffffff;text-decoration:none;
                      padding:12px 26px;border-radius:8px;font-weight:600;font-size:14px'>
              Open SmartAttend →
            </a>
        ");

        $text = "Presence checks scheduled — {$orgName}\n"
              . str_repeat('-', 40) . "\n\n"
              . "Hi {$toName},\n\n"
              . "You'll receive {$checkCount} presence verification {$plural} at random times "
              . "during your shift today. Please respond promptly when one appears in SmartAttend.\n\n"
              . "Open SmartAttend: {$appUrl}\n";

        return self::send($toAddress, $toName, $subject, $html, $text);
    }

    /**
     * Clock-in reminder — sent at 10 AM to employees who have not checked in today.
     */
    public static function sendClockInReminder(
        string $toAddress,
        string $toName,
        string $orgName
    ): bool {
        $appUrl   = defined('APP_URL') ? APP_URL : 'http://localhost/Attendance';
        $today    = date('l, j F Y');
        $subject  = "⏰ Attendance Reminder — Please Clock In";
        $safeName = htmlspecialchars($toName,    ENT_QUOTES, 'UTF-8');
        $safeOrg  = htmlspecialchars($orgName,   ENT_QUOTES, 'UTF-8');
        $safeUrl  = htmlspecialchars($appUrl,     ENT_QUOTES, 'UTF-8');
        $safeDay  = htmlspecialchars($today,      ENT_QUOTES, 'UTF-8');

        $html = self::wrapTemplate("You haven't clocked in yet today", "
            <h2 style='color:#F59E0B;margin:0 0 8px;font-size:20px'>⏰ Clock-In Reminder</h2>
            <p style='color:#374151;margin:0 0 16px'>Hi <strong>{$safeName}</strong>,</p>
            <p style='color:#374151;line-height:1.6;margin:0 0 20px'>
              Your attendance has <strong>not been recorded</strong> for today,
              <strong>{$safeDay}</strong>.
            </p>

            <div style='background:#FEF3C7;border:1px solid #F59E0B;border-radius:8px;
                        padding:14px 18px;margin-bottom:24px'>
              <p style='margin:0;color:#92400E;font-size:14px;line-height:1.5'>
                If you are present, please clock in now. If you are absent or working
                remotely, please notify your supervisor or HR immediately.
              </p>
            </div>

            <a href='{$safeUrl}'
               style='display:inline-block;background:#4F6CF7;color:#ffffff;text-decoration:none;
                      padding:13px 30px;border-radius:8px;font-weight:600;font-size:15px'>
              Clock In Now →
            </a>

            <p style='color:#9ca3af;font-size:12px;margin-top:24px'>
              Organisation: {$safeOrg}
            </p>
        ");

        $text = "ATTENDANCE REMINDER — {$orgName}\n"
              . str_repeat('-', 40) . "\n\n"
              . "Hi {$toName},\n\n"
              . "Your attendance has NOT been recorded for today ({$today}).\n\n"
              . "If you are present, please clock in now.\n"
              . "If you are absent or working remotely, please notify your supervisor.\n\n"
              . "Clock in at: {$appUrl}\n";

        return self::send($toAddress, $toName, $subject, $html, $text);
    }

    /**
     * Clock-out reminder — sent at 5:30 PM to employees still clocked in without a clock-out.
     */
    public static function sendClockOutReminder(
        string $toAddress,
        string $toName,
        string $orgName,
        string $checkInTime
    ): bool {
        $appUrl   = defined('APP_URL') ? APP_URL : 'http://localhost/Attendance';
        $subject  = "🔔 Reminder — Please Clock Out";
        $safeName    = htmlspecialchars($toName,      ENT_QUOTES, 'UTF-8');
        $safeOrg     = htmlspecialchars($orgName,     ENT_QUOTES, 'UTF-8');
        $safeUrl     = htmlspecialchars($appUrl,      ENT_QUOTES, 'UTF-8');
        $safeInTime  = htmlspecialchars($checkInTime, ENT_QUOTES, 'UTF-8');

        $html = self::wrapTemplate("You haven't clocked out yet", "
            <h2 style='color:#EF4444;margin:0 0 8px;font-size:20px'>🔔 Clock-Out Reminder</h2>
            <p style='color:#374151;margin:0 0 16px'>Hi <strong>{$safeName}</strong>,</p>
            <p style='color:#374151;line-height:1.6;margin:0 0 20px'>
              You clocked in at <strong>{$safeInTime}</strong> but have
              <strong>not yet clocked out</strong> for the day.
            </p>

            <div style='background:#FEE2E2;border:1px solid #EF4444;border-radius:8px;
                        padding:14px 18px;margin-bottom:24px'>
              <p style='margin:0;color:#991B1B;font-size:14px;line-height:1.5'>
                Forgetting to clock out affects your working-hours record. Please
                clock out as soon as you can.
              </p>
            </div>

            <a href='{$safeUrl}'
               style='display:inline-block;background:#EF4444;color:#ffffff;text-decoration:none;
                      padding:13px 30px;border-radius:8px;font-weight:600;font-size:15px'>
              Clock Out Now →
            </a>

            <p style='color:#9ca3af;font-size:12px;margin-top:24px'>
              Organisation: {$safeOrg}
            </p>
        ");

        $text = "CLOCK-OUT REMINDER — {$orgName}\n"
              . str_repeat('-', 40) . "\n\n"
              . "Hi {$toName},\n\n"
              . "You clocked in at {$checkInTime} but have not yet clocked out.\n\n"
              . "Please clock out to ensure your working hours are recorded correctly.\n\n"
              . "Clock out at: {$appUrl}\n";

        return self::send($toAddress, $toName, $subject, $html, $text);
    }

    /**
     * Birthday greeting sent to the employee whose birthday is today.
     */
    public static function sendBirthdayGreeting(
        string $toAddress,
        string $toName,
        string $orgName
    ): bool {
        $first    = htmlspecialchars(explode(' ', trim($toName))[0] ?: $toName, ENT_QUOTES, 'UTF-8');
        $safeOrg  = htmlspecialchars($orgName, ENT_QUOTES, 'UTF-8');
        $subject  = "🎂 Happy Birthday, {$first}!";

        $html = self::wrapTemplate("Happy Birthday from {$orgName}!", "
            <div style='text-align:center'>
              <div style='font-size:46px;line-height:1;margin-bottom:8px'>🎂🎉</div>
              <h2 style='color:#4F6CF7;margin:0 0 8px;font-size:22px'>Happy Birthday, {$first}!</h2>
            </div>
            <p style='color:#374151;line-height:1.6;margin:0 0 16px;text-align:center'>
              Everyone at <strong>{$safeOrg}</strong> wishes you a wonderful day filled with
              joy and celebration. Thank you for being part of the team! 🥳
            </p>
        ");

        $text = "Happy Birthday, {$first}!\n\n"
              . "Everyone at {$orgName} wishes you a wonderful day. 🎉\n";

        return self::send($toAddress, $toName, $subject, $html, $text);
    }

    /**
     * Birthday alert sent to HR/admin so they can greet the employee.
     */
    public static function sendBirthdayAlert(
        string $toAddress,
        string $toName,
        string $employeeName,
        string $deptName,
        int $age,
        string $orgName
    ): bool {
        $safeEmp  = htmlspecialchars($employeeName, ENT_QUOTES, 'UTF-8');
        $safeDept = htmlspecialchars($deptName !== '' ? $deptName : '—', ENT_QUOTES, 'UTF-8');
        $safeOrg  = htmlspecialchars($orgName, ENT_QUOTES, 'UTF-8');
        $subject  = "🎂 Birthday today: {$employeeName}";

        $html = self::wrapTemplate("A team member has a birthday today", "
            <h2 style='color:#4F6CF7;margin:0 0 8px;font-size:20px'>🎂 Birthday Today</h2>
            <p style='color:#374151;line-height:1.6;margin:0 0 16px'>
              <strong>{$safeEmp}</strong> ({$safeDept}) is celebrating their birthday today
              and turns <strong>{$age}</strong>. Don't forget to send your wishes! 🎉
            </p>
            <p style='color:#9ca3af;font-size:12px;margin-top:20px'>Organisation: {$safeOrg}</p>
        ");

        $text = "BIRTHDAY TODAY — {$orgName}\n"
              . str_repeat('-', 40) . "\n\n"
              . "{$employeeName} ({$safeDept}) is celebrating their birthday today (turns {$age}).\n"
              . "Don't forget to greet them!\n";

        return self::send($toAddress, $toName, $subject, $html, $text);
    }

    // ── Internal SMTP client ────────────────────────────────────────────────

    private static function smtpSend(
        string $toAddress,
        string $toName,
        string $subject,
        string $htmlBody,
        string $textBody
    ): bool {
        $host     = MAIL_HOST;
        $port     = (int)(defined('MAIL_PORT')          ? MAIL_PORT          : 587);
        $user     = defined('MAIL_USERNAME')             ? MAIL_USERNAME      : '';
        $pass     = defined('MAIL_PASSWORD')             ? MAIL_PASSWORD      : '';
        $enc      = defined('MAIL_ENCRYPTION')           ? MAIL_ENCRYPTION    : 'tls';
        $fromAddr = defined('MAIL_FROM_ADDRESS')         ? MAIL_FROM_ADDRESS  : $user;
        $fromName = defined('MAIL_FROM_NAME')            ? MAIL_FROM_NAME     : (defined('APP_NAME') ? APP_NAME : 'SmartAttend');

        // SSL context — set verify_peer to true in production with a valid cert bundle
        $ctx = stream_context_create([
            'ssl' => [
                'verify_peer'       => defined('MAIL_VERIFY_SSL') ? (bool)MAIL_VERIFY_SSL : false,
                'verify_peer_name'  => defined('MAIL_VERIFY_SSL') ? (bool)MAIL_VERIFY_SSL : false,
            ],
        ]);

        $prefix = ($enc === 'ssl') ? 'ssl://' : 'tcp://';
        $socket = @stream_socket_client(
            $prefix . $host . ':' . $port,
            $errno, $errstr, 30,
            STREAM_CLIENT_CONNECT,
            $ctx
        );
        if (!$socket) {
            throw new \RuntimeException("SMTP connection failed [{$host}:{$port}]: {$errstr} ({$errno})");
        }
        stream_set_timeout($socket, 15);

        // ── Helpers ──────────────────────────────────────────────

        /** Read a (possibly multi-line) SMTP response; returns the full block. */
        $read = function() use ($socket): string {
            $buf = '';
            do {
                $line = fgets($socket, 512);
                if ($line === false) break;
                $buf .= $line;
            } while (isset($line[3]) && $line[3] === '-');
            return $buf;
        };

        $cmd = fn(string $s) => fwrite($socket, $s . "\r\n");

        $expect = function(string $code) use ($read): string {
            $resp = $read();
            if (strncmp(ltrim($resp), $code, 3) !== 0) {
                throw new \RuntimeException("SMTP expected {$code}, got: " . trim($resp));
            }
            return $resp;
        };

        // ── Handshake ─────────────────────────────────────────────

        $read(); // 220 greeting
        $cmd('EHLO ' . (gethostname() ?: 'localhost'));
        $read(); // EHLO capability list (multi-line, consumed fully)

        if ($enc === 'tls') {
            $cmd('STARTTLS');
            $expect('220');
            if (!stream_socket_enable_crypto($socket, true, STREAM_CRYPTO_METHOD_TLS_CLIENT)) {
                throw new \RuntimeException('STARTTLS negotiation failed');
            }
            $cmd('EHLO ' . (gethostname() ?: 'localhost'));
            $read(); // re-read capabilities over TLS
        }

        // ── Authentication ─────────────────────────────────────────

        if ($user !== '') {
            $cmd('AUTH LOGIN');
            $expect('334');
            $cmd(base64_encode($user));
            $expect('334');
            $cmd(base64_encode($pass));
            $expect('235');
        }

        // ── Envelope ──────────────────────────────────────────────

        $cmd("MAIL FROM:<{$fromAddr}>");
        $expect('250');
        $cmd("RCPT TO:<{$toAddress}>");
        $expect('250');
        $cmd('DATA');
        $expect('354');

        // ── MIME message ──────────────────────────────────────────

        $boundary  = 'sa_' . bin2hex(random_bytes(8));
        // Message-ID domain MUST be a real domain — '.local' is reserved and gets
        // penalised by spam filters. Derive it from the From address.
        $fromDomain = ltrim((string)strrchr($fromAddr, '@'), '@') ?: 'smarterattend.com';
        $msgId     = '<' . bin2hex(random_bytes(8)) . '@' . $fromDomain . '>';
        $textBody  = $textBody ?: strip_tags($htmlBody);

        $encName    = '=?UTF-8?B?' . base64_encode($fromName) . '?=';
        $encTo      = '=?UTF-8?B?' . base64_encode($toName ?: $toAddress) . '?=';
        $encSubject = '=?UTF-8?B?' . base64_encode($subject) . '?=';

        $msg  = "Date: " . date('r') . "\r\n";
        $msg .= "Message-ID: {$msgId}\r\n";
        $msg .= "From: {$encName} <{$fromAddr}>\r\n";
        $msg .= "Reply-To: {$encName} <{$fromAddr}>\r\n";
        $msg .= "To: {$encTo} <{$toAddress}>\r\n";
        $msg .= "Subject: {$encSubject}\r\n";
        $msg .= "MIME-Version: 1.0\r\n";
        $msg .= "Content-Type: multipart/alternative; boundary=\"{$boundary}\"\r\n";
        $msg .= "X-Mailer: SmartAttend/" . (defined('APP_VERSION') ? APP_VERSION : '1.0') . "\r\n";
        $msg .= "\r\n";

        // Plain text part
        $msg .= "--{$boundary}\r\n";
        $msg .= "Content-Type: text/plain; charset=UTF-8\r\n";
        $msg .= "Content-Transfer-Encoding: base64\r\n\r\n";
        $msg .= chunk_split(base64_encode($textBody)) . "\r\n";

        // HTML part
        $msg .= "--{$boundary}\r\n";
        $msg .= "Content-Type: text/html; charset=UTF-8\r\n";
        $msg .= "Content-Transfer-Encoding: base64\r\n\r\n";
        $msg .= chunk_split(base64_encode($htmlBody)) . "\r\n";

        $msg .= "--{$boundary}--\r\n";

        // End DATA with <CRLF>.<CRLF>
        fwrite($socket, $msg . "\r\n.\r\n");
        $expect('250');

        $cmd('QUIT');
        fclose($socket);
        return true;
    }

    // ── HTML email wrapper ──────────────────────────────────────────────────

    private static function wrapTemplate(string $preheader, string $content): string {
        $esc = fn(string $s) => htmlspecialchars($s, ENT_QUOTES, 'UTF-8');
        return '<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1.0">
<title>' . $esc($preheader) . '</title>
</head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',Roboto,sans-serif">
  <!-- Preheader text (hidden) -->
  <div style="display:none;max-height:0;overflow:hidden;font-size:1px;color:#f3f4f6">' . $esc($preheader) . '</div>

  <table width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;padding:40px 16px">
    <tr><td align="center">
      <table width="100%" cellpadding="0" cellspacing="0" style="max-width:560px">

        <!-- Header bar -->
        <tr>
          <td style="background:#4F6CF7;padding:24px 32px;border-radius:12px 12px 0 0;text-align:center">
            <div style="color:#fff;font-size:22px;font-weight:800;letter-spacing:-0.5px">SmartAttend</div>
            <div style="color:rgba(255,255,255,0.75);font-size:12px;margin-top:3px">Workforce Management</div>
          </td>
        </tr>

        <!-- Body -->
        <tr>
          <td style="background:#ffffff;padding:32px;border-radius:0 0 12px 12px;
                     border:1px solid #e5e7eb;border-top:none">
            ' . $content . '
            <hr style="border:none;border-top:1px solid #f3f4f6;margin:28px 0">
            <p style="color:#9ca3af;font-size:12px;margin:0;line-height:1.5">
              This is an automated message from SmartAttend. If you did not expect this email,
              please contact your organisation administrator.
            </p>
          </td>
        </tr>

      </table>
    </td></tr>
  </table>
</body>
</html>';
    }

    /**
     * Send an email with a single file attachment (for scheduled CSV exports).
     * Builds its own SMTP connection rather than reusing smtpSend so the
     * multipart/mixed body can include the attachment part.
     */
    public static function sendWithAttachment(
        string $toAddress,
        string $subject,
        string $textBody,
        string $fileContent,
        string $filename
    ): bool {
        if (!defined('MAIL_HOST') || !MAIL_HOST) {
            error_log("[Mailer] MAIL_HOST not configured — skipping attachment email to $toAddress");
            return false;
        }

        $host     = MAIL_HOST;
        $port     = (int)(defined('MAIL_PORT')        ? MAIL_PORT        : 587);
        $user     = defined('MAIL_USERNAME')           ? MAIL_USERNAME    : '';
        $pass     = defined('MAIL_PASSWORD')           ? MAIL_PASSWORD    : '';
        $enc      = defined('MAIL_ENCRYPTION')         ? MAIL_ENCRYPTION  : 'tls';
        $fromAddr = defined('MAIL_FROM_ADDRESS')       ? MAIL_FROM_ADDRESS : $user;
        $fromName = defined('MAIL_FROM_NAME')          ? MAIL_FROM_NAME   : (defined('APP_NAME') ? APP_NAME : 'SmartAttend');

        $ctx = stream_context_create([
            'ssl' => [
                'verify_peer'      => defined('MAIL_VERIFY_SSL') ? (bool)MAIL_VERIFY_SSL : false,
                'verify_peer_name' => defined('MAIL_VERIFY_SSL') ? (bool)MAIL_VERIFY_SSL : false,
            ],
        ]);
        $prefix = ($enc === 'ssl') ? 'ssl://' : 'tcp://';
        $socket = @stream_socket_client($prefix . $host . ':' . $port, $errno, $errstr, 30, STREAM_CLIENT_CONNECT, $ctx);
        if (!$socket) throw new \RuntimeException("SMTP connect failed [{$host}:{$port}]: {$errstr}");
        stream_set_timeout($socket, 15);

        $read = function() use ($socket): string {
            $buf = '';
            do { $line = fgets($socket, 512); if ($line === false) break; $buf .= $line; }
            while (isset($line[3]) && $line[3] === '-');
            return $buf;
        };
        $cmd    = fn(string $s) => fwrite($socket, $s . "\r\n");
        $expect = function(string $code) use ($read): void {
            $resp = $read();
            if (strncmp(ltrim($resp), $code, 3) !== 0) throw new \RuntimeException("SMTP expected {$code}, got: " . trim($resp));
        };

        $read();
        $cmd('EHLO ' . (gethostname() ?: 'localhost'));
        $read();
        if ($enc === 'tls') {
            $cmd('STARTTLS'); $expect('220');
            stream_socket_enable_crypto($socket, true, STREAM_CRYPTO_METHOD_TLS_CLIENT);
            $cmd('EHLO ' . (gethostname() ?: 'localhost')); $read();
        }
        if ($user !== '') {
            $cmd('AUTH LOGIN'); $expect('334');
            $cmd(base64_encode($user)); $expect('334');
            $cmd(base64_encode($pass)); $expect('235');
        }

        $cmd("MAIL FROM:<{$fromAddr}>"); $expect('250');
        $cmd("RCPT TO:<{$toAddress}>"); $expect('250');
        $cmd('DATA'); $expect('354');

        $outer   = 'sa_mix_' . bin2hex(random_bytes(6));
        $safeName = preg_replace('/[^a-zA-Z0-9._-]/', '_', $filename);
        $mimeType = (substr($safeName, -4) === '.csv') ? 'text/csv' : 'application/octet-stream';

        $fromDomain = ltrim((string)strrchr($fromAddr, '@'), '@') ?: 'smartattend.local';
        $msgId      = '<' . bin2hex(random_bytes(8)) . '@' . $fromDomain . '>';
        $encFrom    = '=?UTF-8?B?' . base64_encode($fromName) . '?=';
        $encSubject = '=?UTF-8?B?' . base64_encode($subject) . '?=';

        $msg  = "Date: " . date('r') . "\r\n";
        $msg .= "Message-ID: {$msgId}\r\n";
        $msg .= "From: {$encFrom} <{$fromAddr}>\r\n";
        $msg .= "To: <{$toAddress}>\r\n";
        $msg .= "Subject: {$encSubject}\r\n";
        $msg .= "MIME-Version: 1.0\r\n";
        $msg .= "Content-Type: multipart/mixed; boundary=\"{$outer}\"\r\n\r\n";
        $msg .= "--{$outer}\r\n";
        $msg .= "Content-Type: text/plain; charset=UTF-8\r\n";
        $msg .= "Content-Transfer-Encoding: base64\r\n\r\n";
        $msg .= chunk_split(base64_encode($textBody)) . "\r\n";
        $msg .= "--{$outer}\r\n";
        $msg .= "Content-Type: {$mimeType}; name=\"{$safeName}\"\r\n";
        $msg .= "Content-Transfer-Encoding: base64\r\n";
        $msg .= "Content-Disposition: attachment; filename=\"{$safeName}\"\r\n\r\n";
        $msg .= chunk_split(base64_encode($fileContent)) . "\r\n";
        $msg .= "--{$outer}--\r\n";

        fwrite($socket, $msg . "\r\n.\r\n");
        $expect('250');
        $cmd('QUIT');
        fclose($socket);
        return true;
    }
}
