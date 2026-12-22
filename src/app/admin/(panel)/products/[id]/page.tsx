import { asc, eq } from "drizzle-orm";
import { ArrowRight, ExternalLink } from "lucide-react";
import Link from "@/components/ui/smart-link";
import { notFound } from "next/navigation";
import { db } from "@/db";
import { productImages, products } from "@/db/schema";
import { getCategories } from "@/server/catalog";
import { ProductForm } from "../product-form";
import { CategoryForm } from "./category-form";
import { ImageManager } from "./image-manager";
import { requireAdmin } from "@/server/auth";
import { listMaystroProducts, maystroEnabled } from "@/server/maystro";

export const metadata = { title: "تعديل منتج" };

export default async function EditProductPage({ params, searchParams }: PageProps<"/admin/products/[id]">) {
  // Every admin page re-checks the session against the database: the layout does not re-run on
  // client-side navigation, so a disabled or signed-out admin must be stopped here too.
  await requireAdmin();
  const { id } = await params;
  const { created, upload } = await searchParams;
  const productId = Number(id);
  if (!Number.isInteger(productId)) notFound();
  const [product] = await db.select().from(products).where(eq(products.id, productId)).limit(1);
  if (!product) notFound();
  const [images, categories, maystroProducts] = await Promise.all([
    db.select().from(productImages).where(eq(productImages.productId, productId)).orderBy(asc(productImages.sortOrder), asc(productImages.id)),
    getCategories(),
    // The Maystro catalogue to link this product to (null when Maystro is not connected or unreachable).
    maystroEnabled() ? listMaystroProducts().catch(() => null) : Promise.resolve(null),
  ]);

  return (
    <div className="space-y-6">
      <Link href="/admin/products" className="inline-flex min-h-10 items-center gap-1 text-sm font-medium text-muted hover:text-ink">
        <ArrowRight aria-hidden className="size-4" />
        كل المنتجات
      </Link>
      <header className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-3xl">{product.name}</h1>
        {product.status === "active" ? (
          <Link href={`/products/${product.slug}`} target="_blank" className="inline-flex min-h-10 items-center gap-1.5 font-medium underline underline-offset-4">
            عرض في المتجر
            <ExternalLink aria-hidden className="size-4" />
          </Link>
        ) : null}
      </header>
      {created && upload === "failed" ? (
        <p role="alert" className="rounded-[var(--radius-md)] bg-danger-bg p-3 font-medium text-danger">
          تمت إضافة المنتج، لكن تعذّر رفع بعض الصور. أضفها من قسم الصور أدناه.
        </p>
      ) : created ? (
        <p role="status" className="rounded-[var(--radius-md)] bg-success-bg p-3 font-medium text-success">
          {images.length > 0 ? "تمت إضافة المنتج وصوره." : "تمت إضافة المنتج. أضف صوره الآن."}
        </p>
      ) : null}

      <ImageManager productId={product.id} images={images} />
      <ProductForm product={product} categories={categories} maystroProducts={maystroProducts} />
      <CategoryForm />
    </div>
  );
}
