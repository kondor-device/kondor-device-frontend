"use client";
import { ReactNode, useEffect, useRef, useState } from "react";
import { v4 as uuidv4 } from "uuid";
import { ProductItem } from "@/types/productItem";
import ImagePicker from "./ImagePicker";
import ColorPicker from "./ColorPicker";
import Characteristics from "./Characteristics";
import Complect from "./Complect";
import { useTranslations } from "next-intl";
import Navigation from "./Navigation";
import { formatSum } from "@/utils/formatSum";
import Button from "@/components/shared/buttons/Button";
import { useCartStore } from "@/store/cartStore";
import { useModalStore } from "@/store/modalStore";
import CartPopUp from "@/components/homePage/catalog/cart/CartPopUp";
import { sendGTMEvent } from "@next/third-parties/google";
import { trackTelegramPixel } from "@/lib/telegramPixel";
import Video from "./Video";
import AnimationWrapper from "@/components/homePage/hero/AnimationWrapper";
import { useScreenWidth } from "@/hooks/useScreenWidth";
import { useSearchParams } from "next/navigation";
import { findColorIndex } from "@/utils/colorParam";
import Reviews from "@/components/productPage/reviews/Reviews";
import ProductRating from "@/components/productPage/reviews/ProductRating";
import { scrollToProductSection } from "@/utils/productSectionNavigation";

interface ProductInfoProps {
  product: ProductItem;
  addons: ProductItem[];
  /** Server-rendered <Breadcrumbs/>, passed in as a node so it can be placed
   * below Navigation's fixed tab bar — rendered in normal page flow (before
   * ProductInfo/Navigation), it would sit right where that fixed bar
   * overlays and be hidden underneath it. */
  breadcrumbs?: ReactNode;
  /** Server-rendered landing sections (made in the admin), shown between the photo / price
   * block and the description. Renders nothing when the product has no landing. */
  landing?: ReactNode;
}

const SECTION_ID = "product-page-info";

const PRICE_ID = "product-page-price";

const DESCRIPTION_ID = "description";

export default function ProductInfo({
  product,
  addons,
  breadcrumbs,
  landing,
}: ProductInfoProps) {
  const {
    id,
    video,
    description,
    chars,
    complect,
    coloropts,
    generalname,
    generalnameUk,
    nameUk,
    name,
    price,
    priceDiscount,
    preorder,
    preordertext,
    outOfStock,
    ratingAvg,
    ratingCount = 0,
    ratingDistribution,
    reviews = [],
  } = product;

  const searchParams = useSearchParams();
  const initialColor = searchParams.get("color");

  const initialIndex = findColorIndex(coloropts, initialColor);
  const [selectedColorIndex, setSelectedColorIndex] = useState(
    initialIndex !== -1 ? initialIndex : 0,
  );

  const t = useTranslations();

  const { addToCart } = useCartStore();
  const openModal = useModalStore((state) => state.openModal);

  const screenWidth = useScreenWidth();
  const isDesktop = screenWidth >= 1024 ? true : false;
  const hashHandledFor = useRef<string | null>(null);
  const layoutReady = screenWidth > 0;

  useEffect(() => {
    if (!layoutReady || hashHandledFor.current === id || window.location.hash !== "#reviews") return;
    // The server initially renders the mobile layout. Resolve the review anchor
    // after hydration has selected the actual responsive layout.
    const frame = requestAnimationFrame(() => {
      hashHandledFor.current = id;
      scrollToProductSection("reviews");
    });
    return () => cancelAnimationFrame(frame);
  }, [id, layoutReady, isDesktop]);

  const { photos } = coloropts[selectedColorIndex];

  const savings = (((price - (priceDiscount ?? price)) / price) * 100).toFixed(
    0,
  );

  const html = description
    // 1. Списки: перетворюємо рядки, що починаються з "* ", на <li>...</li>
    .replace(/(?:^|\n)\* (.+)/g, "<li>$1</li>")

    // 2. Обгортаємо всі <li> в один <ul>
    .replace(/((?:<li>.*?<\/li>\n?)+)/g, "\n<ul class='list-disc pl-6'>$1</ul>")

    // 2.5 Видаляємо переноси після </ul>
    .replace(/<\/ul>\n+/g, "</ul>")

    // 3. Жирний текст: **текст** → <strong>текст</strong>
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")

    // 4. Залишкові перенос рядків → <br>
    .replace(/\n/g, "<br>");

  const actualPrice =
    !!priceDiscount && priceDiscount < price ? priceDiscount : price;

  const onAddToCart = () => {
    if (outOfStock) return;

    addToCart({
      id,
      uniqueId: uuidv4(),
      preorder,
      preordertext,
      generalName: generalname,
      name,
      generalNameUk: generalnameUk,
      nameUk,
      priceDiscount,
      price,
      actualPrice,
      image: coloropts[selectedColorIndex]?.photos[0],
      color: coloropts[selectedColorIndex]?.color,
      colorUk: coloropts[selectedColorIndex]?.colorUk,
      code: coloropts[selectedColorIndex]?.code,
      quantity: 1,
    });
    openModal(
      "cartPopUp",
      <CartPopUp shownOnAddonsProducts={addons} />,
      "desk:max-w-[950px] desk:w-[950px] deskxl:max-w-[1681px] deskxl:w-[1681px]",
    );
    trackTelegramPixel("addToCart");
    sendGTMEvent({
      event: "add_to_cart",
      value: actualPrice,
      currency: "UAH",
      items: [
        {
          item_id: coloropts[selectedColorIndex]?.code || id,
          item_name: `${generalnameUk ?? generalname} ${nameUk ?? name}`.trim(),
          item_variant:
            coloropts[selectedColorIndex]?.colorUk ??
            coloropts[selectedColorIndex]?.color,
          price: actualPrice,
          quantity: 1,
        },
      ],
    });
  };

  // One full-width section on every breakpoint, after both product columns.
  const reviewsBlock = (
    <Reviews
      itemId={id}
      reviews={reviews}
      ratingAvg={ratingAvg}
      ratingCount={ratingCount}
      ratingDistribution={ratingDistribution}
    />
  );

  return (
    <>
      <section className="mb-8 desk:mb-[69px]">
        <Navigation product={product} breadcrumbs={breadcrumbs} />
        <div className="container max-w-[1920px]">
          <div className="tabxl:flex gap-x-[80px] desk:gap-x-[120px] w-full mb-5 tab:mb-[100px]">
            <ImagePicker photos={photos} />
            <div
              id={SECTION_ID}
              className="tabxl:w-[calc(50%-40px)] desk:w-[calc(50%-60px)]"
            >
              <AnimationWrapper
                sectionId={SECTION_ID}
                commonStyles={`transition duration-700 ease-slow `}
                visibleStyles="opacity-100 translate-y-0"
                unVisibleStyles="opacity-0 translate-y-[24px]"
              >
                <h1 className="flex flex-wrap gap-x-2 items-center mb-5 desk:mb-9 text-[24px] font-medium leading-[110%] desk:text-[45px]">
                  {/* Space between the spans: flex hides it visually, but without it the heading text reads "МишкаKondor Astra PRO" for search engines */}
                  <span>{generalname}</span>{" "}
                  <span className="text-yellow">{name}</span>
                </h1>
                <ProductRating
                  ratingAvg={ratingAvg}
                  ratingCount={ratingCount}
                />
              </AnimationWrapper>
              {coloropts?.length > 0 ? (
                <ColorPicker
                  coloropts={coloropts}
                  selectedColorIndex={selectedColorIndex}
                  setSelectedColorIndex={setSelectedColorIndex}
                />
              ) : null}
              <AnimationWrapper
                sectionId={PRICE_ID}
                commonStyles={`flex flex-row items-end gap-x-6 mb-5 desk:mb-9 transition duration-700 ease-slow `}
                visibleStyles="opacity-100 translate-y-0 tabxl:delay-[800ms]"
                unVisibleStyles="opacity-0 translate-y-[50px]"
              >
                <p
                  id={PRICE_ID}
                  className="text-[40px] desk:text-[54px] font-bold uppercase leading-none"
                >
                  <span itemProp="price" content={actualPrice.toString()}>
                    {!!priceDiscount && priceDiscount < price
                      ? formatSum(priceDiscount)
                      : formatSum(price)}
                    {t("homePage.catalog.hrn")}
                  </span>
                  <meta itemProp="priceCurrency" content="UAH" />
                </p>
                {!!priceDiscount && priceDiscount < price ? (
                  <div className="flex flex-col-reverse items-end justify-center gap-x-[5px]">
                    <p className="text-[16px] desk:text-[22px] text-grey uppercase line-through font-bold leading-[150%]">
                      {formatSum(price)}
                      {t("homePage.catalog.hrn")}
                    </p>
                    <p className="text-[12px] desk:text-[16px] font-medium desk:leading-[20px] text-yellow">
                      {t("homePage.catalog.economy")}
                      {savings}%
                    </p>
                  </div>
                ) : null}
              </AnimationWrapper>
              <AnimationWrapper
                sectionId={PRICE_ID}
                commonStyles={`flex flex-row items-end gap-x-6 mb-5 desk:mb-9 transition duration-1000 ease-slow`}
                visibleStyles="opacity-100 translate-y-0 scale-[100%] delay-[1000ms]"
                unVisibleStyles="opacity-0 translate-y-0 scale-[70%]"
              >
                {" "}
                <Button
                  onClick={onAddToCart}
                  disabled={outOfStock}
                  className="block w-full max-w-[437px]"
                >
                  {outOfStock
                    ? t("buttons.outOfStock")
                    : preorder
                      ? t("buttons.preOrder")
                      : t("buttons.makeOrder")}
                </Button>
              </AnimationWrapper>
              {!outOfStock && preorder && preordertext ? (
                <AnimationWrapper
                  sectionId={PRICE_ID}
                  commonStyles="-mt-3 mb-5 desk:-mt-6 desk:mb-9 transition duration-1000 ease-slow"
                  visibleStyles="opacity-100 translate-y-0 delay-[1400ms]"
                  unVisibleStyles="opacity-0 translate-y-[12px]"
                >
                  <p className="text-12med desk:text-16med text-yellow">
                    {preordertext}
                  </p>
                </AnimationWrapper>
              ) : null}
            </div>
          </div>
        </div>
        {landing}
        <div className="container max-w-[1920px]">
          <div className="tabxl:flex gap-x-8">
            <div className="tabxl:w-[calc(50%-16px)]">
              {description ? (
                <div
                  id={DESCRIPTION_ID}
                  className="mb-4 tab:mb-8 p-5 desk:py-[56px] desk:px-[76px]  scroll-mt-[142px] tabxl:scroll-mt-[173px] bg-surface rounded-[20px] desk:rounded-[30px] shadow-catalogCard"
                >
                  <AnimationWrapper
                    sectionId={DESCRIPTION_ID}
                    commonStyles={`transition duration-700 ease-slow`}
                    visibleStyles="opacity-100 translate-y-0"
                    unVisibleStyles="opacity-0 translate-y-[24px]"
                  >
                    {" "}
                    <p className="mb-5 text-14bold desk:text-24bold">
                      {t("productPage.description")}
                    </p>
                  </AnimationWrapper>

                  <div
                    className="text-12med desk:text-18med"
                    dangerouslySetInnerHTML={{ __html: html }}
                  ></div>
                </div>
              ) : null}
              {isDesktop ? (
                <Video video={video} className="tab:!mb-8" />
              ) : null}
            </div>
            <div className="tabxl:w-[calc(50%-16px)]">
              {chars?.length > 0 ? (
                <Characteristics characteristics={chars} />
              ) : null}
              {!isDesktop ? <Video video={video} /> : null}
              {complect ? <Complect complectation={complect} /> : null}
            </div>
          </div>
          {reviewsBlock}
        </div>
      </section>
      <div className="fixed tabxl:hidden z-50 left-0 bottom-0 flex items-center justify-center w-full min-h-[88px] px-5 pt-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] rounded-t-[12px] bg-surface shadow-catalogCard">
        <Button
          onClick={onAddToCart}
          disabled={outOfStock}
          className="w-full max-w-[437px]"
        >
          {outOfStock
            ? t("buttons.outOfStock")
            : preorder
              ? t("buttons.preOrder")
              : t("buttons.makeOrder")}
        </Button>
      </div>
    </>
  );
}
