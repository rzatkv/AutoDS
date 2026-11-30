{*
 * Client Area AutoDS panel (iframe + SSO).
 *
 * The beautiful UI lives INSIDE the iframe — it is the AutoDS glass UI
 * itself. This wrapper only frames it to match: magenta -> violet
 * gradient bar, rounded glass card, full-width iframe. The client is
 * already signed in via the SSO token in {$ssoUrl}; no second login.
 * If the iframe cannot load (panel unreachable), the "open in a new tab"
 * link below uses the same signed URL.
 *}
<div class="autods-panel-wrap">
    <div class="autods-panel-bar">
        <span class="autods-panel-title">AutoDS &mdash; پنل مدیریت ترافیک</span>
        <span class="autods-panel-id">{$publicId}</span>
        <a class="btn btn-default btn-sm autods-panel-open" href="{$ssoUrl}" target="_blank" rel="noopener">باز کردن در تب جدید</a>
    </div>
    <iframe src="{$ssoUrl}" class="autods-panel-frame" title="AutoDS panel" allow="fullscreen"></iframe>
    <p class="autods-panel-note">اگر پنل داخل صفحه باز نشد، از دکمه «باز کردن در تب جدید» استفاده کنید.</p>
</div>
{literal}
<style>
.autods-panel-wrap {
    border-radius: 18px;
    overflow: hidden;
    background: rgba(255, 255, 255, 0.6);
    border: 1px solid rgba(168, 85, 247, 0.25);
    box-shadow: 0 8px 32px rgba(139, 92, 246, 0.15);
}
.autods-panel-bar {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 12px 16px;
    background: linear-gradient(135deg, #d946ef 0%, #8b5cf6 100%);
    color: #fff;
}
.autods-panel-title {
    font-weight: 700;
    font-size: 15px;
}
.autods-panel-id {
    opacity: 0.85;
    font-size: 13px;
    direction: ltr;
}
.autods-panel-open {
    margin-inline-start: auto;
    background: rgba(255, 255, 255, 0.92);
    border: none;
    color: #7c3aed;
    font-weight: 600;
}
.autods-panel-frame {
    display: block;
    width: 100%;
    height: 78vh;
    min-height: 560px;
    border: 0;
    background: #fff;
}
.autods-panel-note {
    margin: 0;
    padding: 10px 16px;
    font-size: 12px;
    color: #6b7280;
}
</style>
{/literal}
