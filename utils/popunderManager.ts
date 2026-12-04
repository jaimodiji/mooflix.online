/**
 * Popunder Manager (No-op compatibility stub)
 * Popunders and banners are handled cleanly by Adsterra tags in MonetizationLayer & AdBanners.
 */
export class PopunderManager {
  public static canTrigger(): boolean {
    return false;
  }

  public static trigger(): boolean {
    return false;
  }

  public static initGlobalListener(
    _getIsDisabled?: () => boolean,
    _getIsPlayerActive?: () => boolean
  ) {
    // Intentionally disabled: no click hijacking or smartlink opening.
  }
}
